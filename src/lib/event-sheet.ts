// Draws the event list as one flexible sheet: cards scroll up the page, curl
// over an invisible roller under the filter bar and hang down behind it.
//
// The real list stays in the page underneath. It owns layout, links, focus and
// screen reader text; this only paints it. If WebGL 2 is missing or the context
// is lost, the caller shows that list instead.

const MAX_TEXTURE_WIDTH = 1280
const CAMERA = 820
// Cards stop drawing just after three quarters of a turn, under the roller.
const MAX_TURN = 4.75
const COLUMNS = 40
const ROWS = 72
const DEBRIS = 44

const meshVertex = `#version 300 es
precision highp float;
layout(location=0) in vec2 grid;
uniform vec2 stage;
uniform vec4 rect;
uniform vec2 sheet;
uniform float curlY, radius, time, velocity;
out vec2 uv;
out float turn;
void main() {
  uv = grid;
  vec2 p = rect.xy + grid * rect.zw;
  float across = p.x / stage.x;
  // The roller is fattest mid-page and pinches at the outer edges, which is
  // what rounds the outer corners of the top row.
  float edge = clamp(min(p.x - sheet.x, sheet.y - p.x) / 46., 0., 1.);
  float r = radius * (.58 + .42 * sin(across * 3.14159));
  r *= .3 + .7 * sqrt(1. - (1. - edge) * (1. - edge));
  r *= 1. + .13 * sin(across * 11. + time * .55) + .05 * sin(across * 23. - time * .8);
  p.y += velocity * (sin(across * 6.283 + p.y / stage.y * 2.6) * 9. + sin(across * 3.14159) * 7.);
  float above = curlY - p.y;
  float z = 0.;
  turn = 0.;
  if (above > 0.) {
    turn = above / r;
    p.y = curlY - r * sin(turn);
    z = -r * (1. - cos(turn));
    // The part hanging behind sags in the middle of each card, like loose paper.
    float hang = smoothstep(1.7, 4.7, turn);
    p.y -= hang * r * .85 * (1. - sin(3.14159 * clamp(grid.x * .9 + .08, 0., 1.)));
  }
  float w = (${CAMERA}. - z) / ${CAMERA}.;
  vec2 centred = (p - stage * .5) / (stage * .5);
  gl_Position = vec4(centred.x, -centred.y, 0., w);
}`

const meshFragment = `#version 300 es
precision highp float;
in vec2 uv;
in float turn;
uniform sampler2D card;
uniform float hover, appear;
out vec4 color;
void main() {
  if (turn > ${MAX_TURN}) discard;
  vec4 c = texture(card, uv);
  float sheen = exp(-pow((turn - 1.1) * 1.9, 2.)) * .16;
  float shade = 1. - .2 * smoothstep(1.4, 3.1, turn);
  c.rgb = c.rgb * shade * (1. + hover * .07) + sheen * c.a;
  // Fade the hanging side a little, so captions in front of it stay readable.
  c.rgb = mix(c.rgb, vec3(.9) * c.a, .34 * smoothstep(2.2, 3.6, turn));
  color = c * appear;
}`

const fullVertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`

const roomFragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform vec2 stage;
uniform float time, scroll;
out vec4 color;
float box(vec2 p, vec2 half_, float r) {
  vec2 d = abs(p) - half_ + r;
  return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r;
}
void main() {
  vec2 p = vec2(uv.x * stage.x, (1. - uv.y) * stage.y);
  float x = uv.x;
  float down = 1. - uv.y;
  float g = mix(.925, .845, smoothstep(.1, 1., down));
  g += .05 * exp(-pow((x - .5) * 2.1, 2.));
  // Soft standing columns that drift a little with the scroll.
  float drift = scroll * .00004;
  float bands = smoothstep(.35, .75, sin((x + drift) * 27.) * .6 + sin((x - drift) * 11. + 1.3) * .5);
  g += bands * .045 * smoothstep(.12, .4, down) * (1. - .7 * smoothstep(.55, 1., down));
  // Pale arches at both sides, taller than the page.
  float wide = stage.x * .055;
  for (int side = 0; side < 2; side++) {
    float cx = side == 0 ? -wide * .18 : stage.x + wide * .18;
    float d = box(p - vec2(cx, stage.y * .62), vec2(wide, stage.y * .55), wide * .95);
    g = mix(g, .955 - .1 * down, .75 * (1. - smoothstep(-2., 14., d)));
    g -= .045 * exp(-max(d, 0.) * .02) * step(0., d);
  }
  // Meets the flat page colour at the top, so the join never shows.
  g = mix(.925, g, smoothstep(0., .14, down));
  color = vec4(vec3(g) * vec3(.998, .998, 1.004), 1.);
}`

const debrisVertex = `#version 300 es
precision highp float;
uniform vec2 stage;
uniform float time, scroll;
out vec2 uv;
out float seed;
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void main() {
  float id = float(gl_InstanceID);
  seed = hash(id + 3.);
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float depth = .35 + hash(id + 11.) * .9;
  vec2 at = vec2(hash(id + 21.), hash(id + 31.));
  at.x += sin(time * (.12 + seed * .18) + id) * .025;
  at.y = fract(at.y + time * .006 * depth - scroll * .00022 * depth);
  float spin = time * (.25 + seed * .5) + id * 2.;
  vec2 q = uv * (8. + 13. * depth);
  q.y *= .25 + .75 * abs(cos(spin * .8));
  q.x *= .35 + .65 * abs(sin(spin * .6 + seed));
  float a = spin * .5;
  q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
  vec2 p = vec2(at.x * stage.x, at.y * (stage.y + 80.) - 40.) + q;
  vec2 c = p / stage * 2. - 1.;
  gl_Position = vec4(c.x, -c.y, 0., 1.);
}`

const debrisFragment = `#version 300 es
precision highp float;
in vec2 uv;
in float seed;
out vec4 color;
void main() {
  float d;
  if (seed < .3) {
    vec2 wing = vec2(abs(uv.x), uv.y);
    d = min(length((wing - vec2(.5, .3)) * vec2(1., 1.2)) - .42, length((wing - vec2(.38, -.38)) * vec2(1.1, 1.)) - .32);
  } else {
    d = max(length(uv - vec2(.55, 0.)) - 1.1, length(uv + vec2(.55, 0.)) - 1.1);
    d = max(d, sin(uv.x * 9. + seed * 40.) * .12 - .1 + uv.y * .5 - .3);
  }
  float a = (1. - smoothstep(-.06, .04, d)) * (.2 + .3 * fract(seed * 7.));
  float tone = seed < .3 ? .99 : mix(.48, .74, fract(seed * 13.));
  color = vec4(vec3(tone) * a, a);
}`

const lensFragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D scene;
uniform vec2 stage;
uniform float time, velocity;
out vec4 color;
void main() {
  vec2 c = uv - .5;
  float r2 = dot(c, c);
  vec2 bent = c * (1. + .034 * r2 * 2.);
  // Colours split towards the sides, a little more while moving.
  float side = smoothstep(.3, .52, abs(c.x)) + .35 * smoothstep(.25, .6, r2);
  vec2 split = vec2(c.x, c.y * .35) * side * (.0045 + .005 * min(abs(velocity), 1.));
  vec3 sum = vec3(0.), weight = vec3(0.);
  for (int i = 0; i < 7; i++) {
    float t = float(i) / 6.;
    vec3 w = vec3(smoothstep(.65, .0, t), 1. - abs(t * 2. - 1.), smoothstep(.35, 1., t));
    sum += texture(scene, .5 + bent + split * (t - .5) * 2.).rgb * w;
    weight += w;
  }
  vec3 rgb = sum / weight;
  float grain = fract(sin(dot(floor(uv * stage), vec2(12.9898, 78.233)) + fract(time) * 61.) * 43758.5453);
  color = vec4(rgb + (grain - .5) * .035, 1.);
}`

type Card = {
  item: HTMLElement
  x: number; y: number; w: number; h: number
  texture: WebGLTexture | null
  photo: boolean
  hover: number
  born: number
}

export type EventSheet = { refresh: () => void; destroy: () => void }

export function createEventSheet(options: {
  canvas: HTMLCanvasElement
  section: HTMLElement
  head: HTMLElement
  list: HTMLElement
  onReady: () => void
  onLost: () => void
}): EventSheet | null {
  const { canvas, section, head, list, onReady, onLost } = options
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
  if (!context) return null
  const gl = context

  function program(vertex: string, fragment: string) {
    const made = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(made, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) return null
    const places = new Map<string, WebGLUniformLocation | null>()
    return {
      use: () => gl.useProgram(made),
      set(name: string, ...v: number[]) {
        if (!places.has(name)) places.set(name, gl.getUniformLocation(made, name))
        const at = places.get(name)!
        if (v.length === 1) gl.uniform1f(at, v[0])
        else if (v.length === 2) gl.uniform2f(at, v[0], v[1])
        else gl.uniform4f(at, v[0], v[1], v[2], v[3])
      },
    }
  }

  const mesh = program(meshVertex, meshFragment)
  const room = program(fullVertex, roomFragment)
  const debris = program(debrisVertex, debrisFragment)
  const lens = program(fullVertex, lensFragment)
  if (!mesh || !room || !debris || !lens) return null

  const empty = gl.createVertexArray()
  const gridArray = gl.createVertexArray()
  gl.bindVertexArray(gridArray)
  const points = new Float32Array((COLUMNS + 1) * (ROWS + 1) * 2)
  const order = new Uint16Array(COLUMNS * ROWS * 6)
  let n = 0
  for (let row = 0; row <= ROWS; row++) {
    for (let column = 0; column <= COLUMNS; column++) {
      points[n++] = column / COLUMNS
      points[n++] = row / ROWS
    }
  }
  n = 0
  // Top rows come first. They are always further round the roller, so painting
  // in this order puts nearer parts on top without a depth buffer.
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const a = row * (COLUMNS + 1) + column
      const b = a + COLUMNS + 1
      order.set([a, b, a + 1, a + 1, b, b + 1], n)
      n += 6
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW)
  gl.bindVertexArray(null)

  const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic')
  const drawBuffer = gl.createFramebuffer()
  const readBuffer = gl.createFramebuffer()
  const samples = gl.createRenderbuffer()
  const sceneTexture = gl.createTexture()
  const brush = document.createElement('canvas')
  const pen = brush.getContext('2d')!

  // Touch scrolling already glides, so it needs far less smoothing.
  const follow = window.matchMedia('(pointer: coarse)').matches ? 14 : 3.8
  let quality = Math.min(window.devicePixelRatio || 1, 1.75)
  let width = 0, height = 0
  let cards: Card[] = []
  let headBottom = 0
  let smooth = window.scrollY
  let velocity = 0
  let previous = 0
  let slow = 0
  let frame = 0
  let onScreen = false
  let ready = false
  let dead = false

  function size() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    const w = canvas.width = Math.max(1, Math.round(width * quality))
    const h = canvas.height = Math.max(1, Math.round(height * quality))
    gl.bindRenderbuffer(gl.RENDERBUFFER, samples)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), gl.RGBA8, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawBuffer)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, samples)
    gl.bindTexture(gl.TEXTURE_2D, sceneTexture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, readBuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTexture, 0)
  }

  function drop(card: Card) {
    if (card.texture) gl.deleteTexture(card.texture)
    card.texture = null
    card.photo = false
  }

  // Positions are kept relative to the list, which this file moves itself.
  function measure() {
    const known = new Map(cards.map(card => [card.item, card]))
    const origin = list.getBoundingClientRect()
    cards = Array.from(list.children, child => {
      const item = child as HTMLElement
      const box = item.getBoundingClientRect()
      const old = known.get(item)
      known.delete(item)
      if (old && (Math.abs(old.w - box.width) > .5 || Math.abs(old.h - box.height) > .5)) drop(old)
      return {
        item, x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height,
        texture: old?.texture ?? null, photo: old?.photo ?? false, hover: old?.hover ?? 0, born: old?.born ?? 0,
      }
    })
    known.forEach(drop)
    headBottom = head.offsetHeight
  }

  function fit(text: string, room_: number) {
    if (pen.measureText(text).width <= room_) return text
    let cut = text
    while (cut && pen.measureText(cut + '…').width > room_) cut = cut.slice(0, -1)
    return cut.trimEnd() + '…'
  }

  // Copies what the page laid out (poster, text, rule, arrow) into a texture.
  function paint(card: Card) {
    const scale = Math.min(quality, MAX_TEXTURE_WIDTH / card.w)
    brush.width = Math.round(card.w * scale)
    brush.height = Math.round(card.h * scale)
    pen.setTransform(scale, 0, 0, scale, 0, 0)
    pen.clearRect(0, 0, card.w, card.h)
    const box = card.item.getBoundingClientRect()
    const poster = card.item.querySelector<HTMLElement>('[data-sheet-poster]')!
    const image = poster.querySelector('img')
    const area = poster.offsetHeight
    const loaded = Boolean(image?.complete && image.naturalWidth)
    if (image && loaded) {
      const zoom = Math.max(card.w / image.naturalWidth, area / image.naturalHeight)
      const w = card.w / zoom, h = area / zoom
      pen.drawImage(image, (image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h, 0, 0, card.w, area)
    } else {
      const wash = pen.createLinearGradient(0, 0, card.w, area)
      wash.addColorStop(0, '#33363d')
      wash.addColorStop(1, '#8a8f9a')
      pen.fillStyle = wash
      pen.fillRect(0, 0, card.w, area)
    }
    const lines = Array.from(card.item.querySelectorAll<HTMLElement>('[data-sheet-text]'))
    pen.textBaseline = 'middle'
    for (const line of lines) {
      if (!line.textContent || (loaded && poster.contains(line))) continue
      const style = getComputedStyle(line)
      const at = line.getBoundingClientRect()
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      pen.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
      pen.fillStyle = style.color
      pen.fillText(fit(line.textContent, at.width), at.left - box.left, at.top - box.top + at.height / 2)
    }
    const mark = card.item.querySelector<HTMLElement>('[data-sheet-arrow]')!.getBoundingClientRect()
    const right = mark.right - box.left - 1, bottom = mark.bottom - box.top - 1, reach = mark.width - 3
    pen.strokeStyle = '#1b1b1d'
    pen.lineWidth = 1.5
    pen.beginPath()
    pen.moveTo(right - reach, bottom - reach)
    pen.lineTo(right, bottom)
    pen.moveTo(right, bottom - reach)
    pen.lineTo(right, bottom)
    pen.lineTo(right - reach, bottom)
    pen.stroke()
    pen.fillStyle = '#3a3a3d'
    pen.fillRect(0, card.h - 1.5, card.w, 1)

    card.texture ??= gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, card.texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, brush)
    } catch {
      // A poster host that forbids reuse would taint the canvas; show the list.
      stop()
      onLost()
      return
    }
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (anisotropic) gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    card.photo = loaded || !image
  }

  function draw(now: number) {
    frame = requestAnimationFrame(draw)
    const seconds = now / 1000
    const step = previous ? Math.min((now - previous) / 1000, .1) : 1 / 60
    // Give up some sharpness if the device can't keep pace.
    slow = previous && now - previous > 30 ? slow + 1 : Math.max(0, slow - 1)
    previous = now
    if (slow > 45 && quality > 1) {
      quality = 1
      slow = 0
      size()
      cards.forEach(drop)
    }

    const target = window.scrollY
    const before = smooth
    smooth += (target - smooth) * (1 - Math.exp(-follow * step))
    smooth = Math.min(target + height, Math.max(target - height, smooth))
    if (Math.abs(target - smooth) < .1) smooth = target
    const speed = Math.max(-1.4, Math.min(1.4, (smooth - before) / step / 1400))
    velocity += (speed - velocity) * (1 - Math.exp(-9 * step))

    const lag = target - smooth
    list.style.transform = lag ? `translate3d(0, ${lag}px, 0)` : ''
    const stage = canvas.getBoundingClientRect()
    const listBox = list.getBoundingClientRect()
    const top = listBox.top - stage.top
    const left = listBox.left - stage.left
    const radius = Math.min(92, Math.max(46, width * .066))
    const curlY = head.getBoundingClientRect().top - stage.top + headBottom + radius * .55

    gl.bindFramebuffer(gl.FRAMEBUFFER, drawBuffer)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(empty)
    room!.use()
    room!.set('stage', width, height)
    room!.set('scroll', smooth)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    debris!.use()
    debris!.set('stage', width, height)
    debris!.set('time', seconds)
    debris!.set('scroll', smooth)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, DEBRIS)

    let painted = 0
    for (const card of cards) {
      const y = top + card.y
      const gone = curlY - (y + card.h) > radius * MAX_TURN * 1.2
      if (gone || y > height + 40) {
        if (y > height * 2.5 || y + card.h < -height * 1.5) drop(card)
        continue
      }
      if (!card.texture || (!card.photo && card.item.querySelector('img')?.naturalWidth)) {
        // One upload per frame keeps fast scrolling smooth.
        if (painted++ < 1 || !card.texture) paint(card)
        if (dead) return
      }
      if (!card.born) card.born = now
      const wanted = card.item.matches(':hover, :focus-within') ? 1 : 0
      card.hover += (wanted - card.hover) * (1 - Math.exp(-10 * step))
      mesh!.use()
      mesh!.set('stage', width, height)
      mesh!.set('rect', left + card.x, y, card.w, card.h)
      mesh!.set('sheet', left, left + listBox.width)
      mesh!.set('curlY', curlY)
      mesh!.set('radius', radius)
      mesh!.set('time', seconds)
      mesh!.set('velocity', velocity)
      mesh!.set('hover', card.hover)
      mesh!.set('appear', Math.min(1, (now - card.born) / 260 + .05))
      gl.bindTexture(gl.TEXTURE_2D, card.texture)
      gl.bindVertexArray(gridArray)
      gl.drawElements(gl.TRIANGLES, COLUMNS * ROWS * 6, gl.UNSIGNED_SHORT, 0)
    }

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawBuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, readBuffer)
    gl.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(empty)
    lens!.use()
    lens!.set('stage', width, height)
    lens!.set('time', seconds)
    lens!.set('velocity', velocity)
    gl.bindTexture(gl.TEXTURE_2D, sceneTexture)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    if (!ready) {
      ready = true
      onReady()
    }
  }

  function schedule() {
    const run = onScreen && !document.hidden && !dead
    if (run && !frame) {
      previous = 0
      smooth = window.scrollY
      frame = requestAnimationFrame(draw)
    } else if (!run && frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }

  function refresh() {
    if (dead) return
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) size()
    measure()
  }

  function lost(event: Event) {
    event.preventDefault()
    stop()
    onLost()
  }

  const resized = new ResizeObserver(refresh)
  const seen = new IntersectionObserver(entries => {
    onScreen = entries[entries.length - 1].isIntersecting
    schedule()
  }, { rootMargin: '120px' })

  function stop() {
    if (dead) return
    dead = true
    cancelAnimationFrame(frame)
    resized.disconnect()
    seen.disconnect()
    document.removeEventListener('visibilitychange', schedule)
    canvas.removeEventListener('webglcontextlost', lost)
    list.style.transform = ''
  }

  canvas.addEventListener('webglcontextlost', lost)
  document.addEventListener('visibilitychange', schedule)
  size()
  measure()
  // Text is copied from the page, so repaint once the web font arrives.
  document.fonts.ready.then(() => { if (!dead) cards.forEach(drop) })
  resized.observe(canvas)
  resized.observe(list)
  resized.observe(head)
  seen.observe(section)

  return {
    refresh,
    destroy() {
      stop()
      cards.forEach(drop)
      gl.deleteTexture(sceneTexture)
      gl.deleteRenderbuffer(samples)
      gl.deleteFramebuffer(drawBuffer)
      gl.deleteFramebuffer(readBuffer)
    },
  }
}
