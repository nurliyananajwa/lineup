import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const base = process.env.LINEUP_PREVIEW_TEST_URL
if (process.env.LINEUP_LOCAL_E2E !== '1' || !base || !['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Development preview checks require an explicit loopback test URL.')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.setDefaultTimeout(60000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => {
  if (message.type() === 'error') {
    console.log('DEV_PREVIEW_CONSOLE_ERROR ' + message.text())
    if (!message.text().startsWith('Failed to load resource:')) errors.push(message.text())
  }
})
async function assertDashboardAccessibility(role) {
  await page.locator('.events-table .event-name-cell p').first().waitFor()
  const accountMenu = page.locator('.workspace-toolbar-account summary')
  await accountMenu.waitFor()
  const session = await page.context().newCDPSession(page)
  const desktop = page.viewportSize()
  try {
    for (const width of [desktop.width, 320]) {
      await page.setViewportSize({ width, height: desktop.height })
      const { root } = await session.send('DOM.getDocument')
      const { nodeId } = await session.send('DOM.querySelector', {
        nodeId: root.nodeId, selector: '.workspace-toolbar-account summary',
      })
      const { nodes } = await session.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })
      assert.equal(nodes[0]?.ignored, false, `Account menu is exposed at ${width}px`)
      assert.equal(nodes[0]?.name?.value, `Alex Morgan ${role} Account menu`)
    }
  } finally {
    await page.setViewportSize(desktop)
    await session.detach()
  }
  if (!await page.evaluate(() => Boolean(window.axe))) {
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('axe-core/axe.min.js')) })
  }
  const violations = await page.evaluate(async () => {
    await document.fonts.ready
    const result = await window.axe.run(document, {
      runOnly: { type: 'rule', values: ['color-contrast', 'label-content-name-mismatch'] },
    })
    return result.violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    }))
  })
  assert.deepEqual(violations, [], `${role} dashboard accessibility: ${JSON.stringify(violations)}`)
  console.log(`PASS ${role} dashboard contrast and accessible labels`)
}

try {
  const production = await page.request.get('http://localhost:3001/dev-preview')
  assert.equal(production.status(), 404, 'Production must not expose the development preview')
  assert.equal((await production.text()).includes('Sample data. Explore both dashboards'), false)
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  const mainNav = page.getByRole('navigation', { name: 'Main navigation', exact: true })
  await mainNav.getByRole('link', { name: 'Lineup', exact: true }).waitFor()
  await page.waitForFunction(() => {
    const header = document.querySelector('nav[aria-label="Main navigation"]')?.closest('header')
    if (!header) return false
    const channels = getComputedStyle(header).backgroundColor.match(/[\d.]+/g)?.map(Number)
    return channels?.slice(0, 3).every(channel => channel === 255) && channels[3] > .69 && channels[3] < .71
  }, undefined, { timeout: 15000 }).catch(async error => {
    const diagnostics = await mainNav.evaluate(node => {
      const header = node.closest('header')
      const style = getComputedStyle(header)
      return { background: style.backgroundColor, theme: style.getPropertyValue('--site-nav-background'), headerClass: header.className }
    })
    throw new Error(`Landing navigation theme did not apply: ${JSON.stringify(diagnostics)}`, { cause: error })
  })
  const featured = page.getByRole('region', { name: 'Featured events', exact: true })
  const gallery = featured.getByRole('list', { name: 'Featured event posters' })
  const cards = gallery.getByRole('listitem')
  await cards.last().waitFor({ state: 'attached' })
  assert.equal(await cards.count(), 24)
  const first = await cards.nth(0).boundingBox()
  const second = await cards.nth(1).boundingBox()
  assert.ok(first && second && Math.abs(first.y - second.y) < 1 && second.x > first.x, 'Posters should appear side by side on desktop')

  const music = featured.getByRole('button', { name: /^Music / })
  await music.click()
  assert.equal(await music.getAttribute('aria-pressed'), 'true')
  assert.equal(await cards.count(), 4)
  await featured.getByRole('button', { name: 'Preview event: After Hours Jazz' }).click()
  const eventPreview = page.getByRole('dialog', { name: 'After Hours Jazz' })
  await eventPreview.getByText('Sample event').waitFor()
  await page.keyboard.press('Escape')
  await eventPreview.waitFor({ state: 'hidden' })
  await featured.getByRole('button', { name: 'All 24', exact: true }).click()
  assert.equal(await cards.count(), 24)

  const entering = cards.nth(4).getByTestId('landing-poster')
  await entering.evaluate(node => {
    const poster = node.parentElement.getBoundingClientRect()
    window.scrollTo({ top: scrollY + poster.top - innerHeight * .9, behavior: 'instant' })
  })
  await page.waitForFunction(() => {
    const poster = document.querySelectorAll('[data-testid="landing-poster"]')[4]
    const transform = new DOMMatrixReadOnly(getComputedStyle(poster).transform)
    return transform.m23 > .25 && transform.m42 > 16
  })
  await entering.evaluate(node => {
    const poster = node.parentElement.getBoundingClientRect()
    window.scrollTo({ top: scrollY + poster.top - innerHeight * .35, behavior: 'instant' })
  })
  await page.waitForFunction(() => {
    const poster = document.querySelectorAll('[data-testid="landing-poster"]')[4]
    const transform = new DOMMatrixReadOnly(getComputedStyle(poster).transform)
    return Math.abs(transform.m23) < .01 && Math.abs(transform.m42) < 1
  })
  await entering.evaluate(node => {
    const poster = node.parentElement.getBoundingClientRect()
    window.scrollTo({ top: scrollY + poster.top + poster.height * .7, behavior: 'instant' })
  })
  await page.waitForFunction(() => {
    const poster = document.querySelectorAll('[data-testid="landing-poster"]')[4]
    const transform = new DOMMatrixReadOnly(getComputedStyle(poster).transform)
    return transform.m23 < -.25 && transform.m42 < -16
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await entering.evaluate(node => getComputedStyle(node).animationName), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileFirst = await cards.nth(0).boundingBox()
  const mobileSecond = await cards.nth(1).boundingBox()
  assert.ok(mobileFirst && mobileSecond && mobileSecond.y > mobileFirst.y && Math.abs(mobileSecond.x - mobileFirst.x) < 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mainNav.getByRole('link', { name: 'Log in', exact: true }).click()
  await page.waitForURL('**/login')
  await page.waitForFunction(() => {
    const nav = document.querySelector('nav[aria-label="Main navigation"]')
    return nav && getComputedStyle(nav.parentElement).backgroundColor === 'rgb(255, 255, 255)'
  })
  await page.getByRole('link', { name: 'Preview without an account', exact: false }).click()
  await page.getByRole('region', { name: 'Development preview', exact: true }).waitFor()
  assert.equal(await page.getByTestId('metric-ticket').textContent(), '72')
  await assertDashboardAccessibility('Event organiser')
  const pending = page.getByRole('region', { name: 'Pending review', exact: true })
  assert.ok(await pending.evaluate(node => Boolean(node.closest('.workspace-priorities')?.nextElementSibling?.classList.contains('dashboard-columns'))))
  const summaryBox = await page.getByRole('region', { name: 'Event summary', exact: true }).boundingBox()
  const pendingBox = await pending.boundingBox()
  assert.ok(summaryBox && pendingBox && pendingBox.y < summaryBox.y, 'Pending review should sit above the metrics')
  const updates = page.getByRole('region', { name: 'Recent updates', exact: true })
  const latest = updates.getByRole('article', { name: 'New registration for Open-Air Cinema', exact: true })
  await latest.getByText('Latest update', { exact: true }).waitFor()
  assert.equal(await updates.getByRole('list').getByText('Open-Air Cinema', { exact: true }).count(), 0)
  assert.ok(await updates.evaluate(node => node.previousElementSibling?.getAttribute('aria-labelledby') === 'spotlight-title'))
  assert.equal(await page.getByTestId('metric-circle-check').textContent(), '18')
  await page.getByRole('link', { name: 'Create event', exact: true }).waitFor()
  const map = page.getByRole('region', { name: 'Venue map', exact: true })
  const mapFrame = map.locator('iframe')
  assert.equal(await mapFrame.count(), 0)
  await map.getByRole('link', { name: 'Get directions' }).waitFor()
  await page.route('https://www.openstreetmap.org/**', route => route.abort())
  await map.getByRole('button', { name: /The Makers’ Meet/ }).click()
  assert.equal(await map.getByRole('button', { name: /The Makers’ Meet/ }).getAttribute('aria-pressed'), 'true')
  await map.getByRole('button', { name: 'Open interactive map' }).click()
  const mapDialog = map.getByRole('dialog', { name: 'Perdana Botanical Garden', exact: true })
  assert.equal(await mapFrame.getAttribute('title'), 'Map of Perdana Botanical Garden')
  await mapDialog.getByRole('link', { name: 'Get directions' }).waitFor()
  await mapDialog.getByRole('button', { name: 'Close map' }).click()
  await mapFrame.waitFor({ state: 'detached' })
  await mapDialog.waitFor({ state: 'hidden' })
  await page.unroute('https://www.openstreetmap.org/**')
  assert.match(await map.getByRole('link', { name: 'Get directions' }).getAttribute('href'), /destination=3\.1437%2C101\.6838/)
  await page.getByRole('region', { name: 'Ticket & attendance', exact: true }).getByText('25%', { exact: true }).waitFor()
  const ticketPanel = page.getByRole('region', { name: 'Ticket & attendance', exact: true })
  await ticketPanel.getByText('48 registered', { exact: true }).waitFor()
  await ticketPanel.getByRole('button', { name: 'Check-ins', exact: true }).click()
  await ticketPanel.getByText('Creative Coding Lab', { exact: true }).waitFor()
  await ticketPanel.getByText('18 checked in', { exact: true }).waitFor()
  await ticketPanel.getByRole('button', { name: 'Registrations', exact: true }).click()
  const chart = page.getByRole('group', { name: /Daily registrations/ })
  const days = chart.getByRole('button')
  await days.last().focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await days.nth(5).getAttribute('aria-pressed'), 'true')
  await days.first().click()
  assert.equal(await days.first().getAttribute('aria-pressed'), 'true')
  const eventList = page.getByRole('region', { name: 'My events', exact: true })
  const planning = page.locator('.dashboard-planning')
  const planningBox = await planning.boundingBox()
  const eventListBox = await eventList.boundingBox()
  assert.ok(planningBox && eventListBox && eventListBox.y >= planningBox.y + planningBox.height, 'My events should sit below the venue map and calendar')
  assert.ok(Math.abs(eventListBox.width - planningBox.width) < 1, 'My events should span the full dashboard width')
  await page.getByRole('link', { name: 'Review changes for Photography Walk' }).click()
  await eventList.getByRole('link', { name: 'Photography Walk', exact: true }).waitFor()
  await eventList.getByLabel('Search your events').fill('')
  await eventList.getByRole('button', { name: 'Upcoming', exact: true }).click()
  await eventList.getByText('Date: soonest first', { exact: true }).waitFor()
  assert.match(await eventList.getByRole('row').nth(1).innerText(), /Open-Air Cinema/)
  await eventList.getByRole('button', { name: 'All events', exact: true }).click()
  await page.getByRole('navigation', { name: 'Preview role', exact: true }).getByRole('link', { name: 'Admin', exact: true }).click()
  await page.getByRole('link', { name: 'Review events', exact: false }).first().waitFor()
  assert.equal(await page.getByRole('navigation', { name: 'Preview role' }).getByRole('link', { name: 'Admin', exact: true }).getAttribute('aria-current'), 'page')
  await assertDashboardAccessibility('Administrator')
  await page.getByRole('region', { name: 'Approval queue' }).getByRole('link', { name: 'Show pending events' }).click()
  assert.equal(await page.getByRole('button', { name: 'Pending', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: 'All events', exact: true }).click()
  await page.getByRole('navigation', { name: 'Preview role' }).getByRole('link', { name: 'Organiser', exact: true }).click()
  await page.getByRole('link', { name: 'Create event', exact: true }).waitFor()
  await page.getByLabel('Search your events').fill('Design for Everyone')
  await page.getByRole('region', { name: 'My events' }).getByRole('link', { name: 'Design for Everyone', exact: true }).waitFor()
  await page.getByLabel('Search your events').fill('')
  await page.evaluate(async () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); window.scrollTo(0, 0); await document.fonts.ready })
  const image = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true, animations: 'disabled' })
  console.log('LINEUP_SCREENSHOT_START:development-preview')
  console.log(image.toString('base64'))
  console.log('LINEUP_SCREENSHOT_END:development-preview')
  const issues = await page.evaluate(async () => {
    for (const portal of document.querySelectorAll('nextjs-portal')) {
      for (const button of portal.shadowRoot?.querySelectorAll('button') ?? []) {
        if (/\d+\s*Issue/.test(button.textContent ?? '')) button.click()
      }
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return [...document.querySelectorAll('nextjs-portal')].map(portal => [...(portal.shadowRoot?.children ?? [])].filter(e => e.tagName !== 'STYLE').map(e => e instanceof HTMLElement ? e.innerText : '').join('\n')).join('\n').slice(0, 10000)
  })
  console.log('DEV_PREVIEW_ISSUES ' + JSON.stringify(issues))
  await page.reload()
  await page.getByRole('region', { name: 'Development preview', exact: true }).waitFor()
  const sidebar = page.locator('.workspace-sidebar')
  const desktopSidebar = await sidebar.boundingBox()
  assert.ok(desktopSidebar && desktopSidebar.width >= 260, 'Desktop sidebar should have room for navigation labels')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  assert.ok(desktopSidebar.x > 0 && desktopSidebar.y > 0, 'Desktop sidebar should float inside the viewport')
  const body = page.locator('.workspace-body')
  const expandedBody = await body.boundingBox()
  await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click()
  const expand = sidebar.getByRole('button', { name: 'Expand sidebar' })
  assert.equal(await expand.getAttribute('aria-expanded'), 'false')
  await sidebar.evaluate(async node => {
    await new Promise(requestAnimationFrame)
    await Promise.all(node.getAnimations().map(animation => animation.finished))
  })
  const rail = await sidebar.boundingBox()
  const collapsedBody = await body.boundingBox()
  assert.ok(rail && rail.width < 100 && expandedBody && collapsedBody && collapsedBody.x < expandedBody.x)
  assert.equal(await sidebar.getByRole('link', { name: 'My events' }).getAttribute('href'), '/dev-preview?role=organizer#events')
  await expand.click()
  assert.equal(await sidebar.getByRole('button', { name: 'Collapse sidebar' }).getAttribute('aria-expanded'), 'true')
  const header = page.locator('.workspace-topbar')
  await header.locator('summary').click()
  await header.getByRole('link', { name: 'Exit preview', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await header.getByRole('link', { name: 'Exit preview', exact: true }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: 'Search workspace', exact: true })
  const searchInput = search.getByRole('searchbox', { name: 'Find a workspace page' })
  await searchInput.fill('calendar')
  await search.getByRole('link', { name: 'Calendar', exact: true }).waitFor()
  await searchInput.press('Enter')
  await page.waitForURL('**#calendar')
  await search.waitFor({ state: 'hidden' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await sidebar.evaluate(node => getComputedStyle(node).transitionDuration), '0s')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const width of [1440, 1100, 1017, 820, 320]) {
    await page.setViewportSize({ width, height: 812 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const overviewTracks = await page.locator('.dashboard-columns').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)
    assert.equal(overviewTracks, width === 1440 ? 2 : 1, 'Overview should reflow within the available dashboard width')
    const planningTracks = await planning.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)
    assert.equal(planningTracks, width === 320 ? 1 : 2)
    for (const selector of ['.dashboard-columns', '.dashboard-updates-stack', '.dashboard-planning']) {
      const row = await page.locator(selector).evaluate(node => {
        const style = getComputedStyle(node)
        const [first, second] = Array.from(node.children, card => card.getBoundingClientRect())
        return { paired: style.display === 'grid' && style.gridTemplateColumns.split(' ').length === 2, difference: Math.abs(first.bottom - second.bottom) }
      })
      if (row.paired) assert.ok(row.difference < 1, `Cards in ${selector} should end together at ${width}px`)
    }
  }
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
  await page.getByRole('dialog', { name: 'Workspace menu', exact: true }).getByRole('link', { name: 'Overview', exact: true }).click()
  await page.getByRole('region', { name: 'Development preview', exact: true }).waitFor()
  await page.goto(base + '/organizer')
  await page.waitForURL('**/login?next=*')
  assert.deepEqual(errors, [])
  console.log('PASS anonymous development preview, both roles, real-route protection, mobile layout and production 404')
} finally { await browser.close() }
