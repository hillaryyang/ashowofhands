import {info, showProgress} from "./about.js"
import {galleryDrawings, drawingId, setVisitorCredit} from "./queue.js?v=credit6"
import {paint, evenly} from "./ink.js?v=2"

const get = id => document.getElementById(id)
const grid = get("grid"), viewer = get("viewer"), search = get("search")
const tabs = [...document.querySelectorAll("[data-view]")]
const time = m => (Math.floor(m / 60) || 12) + ":" + String(m % 60).padStart(2, "0")
const archiveDate = new Intl.DateTimeFormat("en-US", {month:"short", day:"numeric", year:"numeric", timeZone:"UTC"})
const currentHour = () => new Date().getHours() % 12
const phoneLayout = matchMedia("(max-width: 600px), (orientation: landscape) and (max-height: 520px)")
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)")
const clockFaces = []
let view, hour
let drawings = [], results = [], current, frame, loaded = false

// Keep searches in this history entry, out of links copied to other people.
function restoreView() {
  const params = new URLSearchParams(location.search)
  const savedHour = params.get("hour")
  const nextView = params.get("view") === "missing" ? "missing" : "all"
  const nextHour = nextView === "missing" && /^(?:[0-9]|1[01])$/.test(savedHour) ? Number(savedHour) : currentHour()
  const query = history.state?.query ?? ""
  if (view !== nextView || hour !== nextHour || search.value !== query) {
    view = nextView
    hour = nextHour
    search.value = query
    render()
  }
}

function saveView() {
  const url = new URL(location.href)
  if (view === "missing") {
    url.searchParams.set("view", "missing")
    url.searchParams.set("hour", hour)
  } else {
    url.searchParams.delete("view")
    url.searchParams.delete("hour")
  }
  history.replaceState({...history.state, query:search.value}, "", url)
}

async function load() {
  const status = get("status")
  get("retry").hidden = true
  status.classList.add("loading")
  status.textContent = "loading..."
  try {
    const [originals, {hours, extras}] = await Promise.all([
      fetch("./minutes.json").then(r => r.json()),
      galleryDrawings()
    ])
    drawings = []
    for (let minute = 0; minute < 720; minute++) {
      const visitors = (hours[minute] || []).map(item => galleryItem(item, minute, true))
      // Original sketches still tell time. Gallery-only drawings never fill gaps.
      const original = originals[minute]
      const originalFace = original && {...original, minute, id:"original-" + minute, onClock:true, original:true}
      clockFaces[minute] = visitors[0] ?? originalFace
      drawings.push(...visitors, ...(extras[minute] || []).map(item => galleryItem(item, minute, false)))
    }
    const filled = clockFaces.filter(Boolean).length
    showProgress(filled - Object.keys(originals).length, 720 - filled)
    loaded = true
    render()
    openLink()
  } catch {
    status.textContent = "couldn’t load the gallery."
    get("retry").hidden = false
  } finally {
    status.classList.remove("loading")
  }
}

function galleryItem(item, minute, onClock) {
  return {...item, minute, onClock, id:drawingId(item), credit:item.name || "anonymous"}
}

// Paint only the rows near the viewport, so phones needn't hold hundreds of bitmaps.
const lazy = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!target.isConnected) continue
    if (isIntersecting) {
      target.width = target.height = 300
      paint(target, results[Number(target.dataset.index)].strokes)
    } else target.width = target.height = 1
  }
}, {rootMargin:"300px"})

function tile(item, index) {
  const link = document.createElement("a")
  link.className = "tile"
  link.href = "#" + item.id
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  canvas.dataset.index = index
  link.append(canvas)
  lazy.observe(canvas)
  const stamp = document.createElement("time")
  stamp.textContent = time(item.minute)
  link.append(stamp)
  if (item.credit) {
    const credit = document.createElement("span")
    credit.textContent = item.credit
    link.append(credit)
  }
  return link
}

function renderHour(query) {
  const first = hour * 60
  const range = time(first) + " to " + time(first + 59)
  get("hourRange").textContent = range
  results = clockFaces.slice(first, first + 60).filter(Boolean)
  const slots = []
  let remaining = 0
  let matches = 0
  for (let minute = first; minute < first + 60; minute++) {
    const stamp = time(minute)
    const slot = document.createElement("div")
    slot.className = "minuteSlot"
    if (clockFaces[minute]) {
      const item = clockFaces[minute]
      const link = document.createElement("a")
      link.className = "filled"
      link.href = "#" + item.id
      link.setAttribute("aria-label", "View drawing for " + stamp)
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 144
      canvas.setAttribute("aria-hidden", "true")
      paint(canvas, item.strokes)
      link.append(canvas)
      slot.append(link)
    } else {
      remaining++
      if (!query || stamp.startsWith(query)) {
        matches++
        const link = document.createElement("a")
        link.href = "./?at=" + stamp + "&from=missing#draw"
        link.setAttribute("aria-label", "Draw " + stamp)
        link.textContent = stamp
        slot.append(link)
      }
    }
    slots.push(slot)
  }
  get("hourGrid").replaceChildren(...slots)
  get("hourNote").textContent = !remaining ? "this hour is filled!" :
    query && !matches ? "no missing minutes match that time." : ""
}

function render() {
  const missing = view === "missing"
  const query = search.value.trim().toLowerCase()
  const clockQuery = query.replace(/^(\d{1,2})[. ]?(\d{2})$/, "$1:$2").replace(/^0(?=\d:)/, "")
  const numeric = /^\d{1,2}(:\d{0,2})?$/.test(clockQuery)
  search.placeholder = missing ? "search by time" : "search by name or time"
  search.setAttribute("aria-label", search.placeholder)
  get("note").hidden = missing || !numeric
  for (const tab of tabs) tab.setAttribute("aria-pressed", tab.dataset.view === view)
  if (!loaded) return
  get("hours").hidden = !missing
  grid.hidden = missing
  lazy.disconnect()
  if (missing) {
    grid.replaceChildren()
    get("status").textContent = ""
    const requestedHour = /^(1[0-2]|[1-9])(?::\d{0,2})?$/.exec(clockQuery)
    if (requestedHour && Number(requestedHour[1]) % 12 !== hour) {
      hour = Number(requestedHour[1]) % 12
      saveView()
    }
    const hourQuery = requestedHour && !clockQuery.includes(":") ? clockQuery + ":" : clockQuery
    renderHour(hourQuery)
    return
  }
  results = drawings.filter(item => {
    if (!query) return true
    if (numeric && time(item.minute).startsWith(clockQuery)) return true
    return item.credit?.toLowerCase().includes(query)
  })
  get("status").textContent = results.length ? "" : query ? "no matches. try another search?" : "no visitor drawings yet."
  grid.replaceChildren(...results.map(tile))
}

function replay() {
  if (!current) return
  cancelAnimationFrame(frame)
  const canvas = get("play").firstElementChild
  const strokes = evenly(current.strokes)
  const last = strokes.at(-1)?.[2].at(-1) || 1
  const duration = Math.min(2400, Math.max(650, last * .6))
  const start = performance.now()
  paint(canvas, strokes, 0)
  function draw(now) {
    const progress = Math.max(0, (now - start) / duration)
    paint(canvas, strokes, progress >= 1 ? Infinity : progress * last)
    if (progress < 1) frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
}

function openLink() {
  const id = location.hash.slice(1)
  if (id === "about") {
    viewer.close()
    if (!info.open) info.showModal()
    return
  }
  if (info.open) info.close()
  if (!loaded) return
  current = results.find(item => item.id === id) ?? drawings.find(item => item.id === id)
  cancelAnimationFrame(frame)
  if (!current) {
    viewer.close()
    if (id) get("status").textContent = "this drawing is no longer here."
    return
  }
  if (!results.includes(current)) {
    search.value = ""
    view = "all"
    saveView()
    render()
  }
  get("position").textContent = (results.indexOf(current) + 1) + " / " + results.length
  get("prev").hidden = get("next").hidden = results.length < 2
  get("minute").textContent = time(current.minute)
  get("goClock").hidden = !current.onClock
  if (current.onClock) {
    const at = "./?at=" + time(current.minute)
    get("goClock").href = current.original ? at : at + "&drawing=" + current.id
  } else get("goClock").removeAttribute("href")
  if (current.original) {
    get("byline").textContent = "Google Quick, Draw! · " + archiveDate.format(new Date(current.date)).toLowerCase()
  } else {
    setVisitorCredit(get("byline"), current)
  }
  get("feedback").textContent = ""
  if (!viewer.open) {
    viewer.showModal()
    get("viewerTop").focus({preventScroll:true})
  }
  const play = get("play")
  const canvas = play.firstElementChild
  const size = Math.min(920, Math.ceil(play.clientWidth * window.devicePixelRatio))
  if (size > 0 && canvas.width !== size) canvas.width = canvas.height = size
  if (phoneLayout.matches && !reducedMotion.matches) replay()
  else paint(canvas, current.strokes)
}

// Open in the click itself. Keep a shareable fragment without asking the browser
// to navigate to it and restore scroll or focus underneath the dialog.
document.querySelector("main").addEventListener("click", event => {
  const link = event.target.closest("a.tile, a.filled")
  if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  history.pushState({...history.state, fromGrid:true}, "", link.hash)
  openLink()
})

function step(direction) {
  const index = (results.indexOf(current) + direction + results.length) % results.length
  history.replaceState(history.state, "", "#" + results[index].id)
  openLink()
}

function closeOverlay() {
  // Pop the one entry we pushed. A shared link has no grid entry behind it.
  if (history.state?.fromGrid) {
    history.back()
    return
  }
  history.replaceState(history.state, "", location.pathname + location.search)
  openLink()
}

function copyOnLocalPreview(text) {
  // The phone preview runs on HTTP, where the asynchronous clipboard API is unavailable.
  const focused = document.activeElement
  const buffer = document.createElement("textarea")
  buffer.className = "clipboardBuffer"
  buffer.value = text
  buffer.readOnly = true
  buffer.tabIndex = -1
  viewer.append(buffer)
  try {
    buffer.focus({preventScroll:true})
    buffer.select()
    buffer.setSelectionRange(0, text.length)
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    buffer.remove()
    focused?.focus({preventScroll:true})
  }
}

get("copy").onclick = async () => {
  const item = current
  const url = item.onClock ? get("goClock").href : location.href
  let copied
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      copied = true
    } else {
      copied = copyOnLocalPreview(url)
    }
  } catch {
    copied = current === item && copyOnLocalPreview(url)
  }
  if (current === item) get("feedback").textContent = copied ? "link copied!" : "couldn’t copy link"
}
get("about").onclick = () => {
  history.pushState({...history.state, fromGrid:true}, "", "#about")
  openLink()
}
info.onclose = () => {
  if (location.hash === "#about") closeOverlay()
}
get("commission").disabled = false
get("commission").onclick = () => location.assign("./#draw")
get("close").onclick = get("closeBackdrop").onclick = closeOverlay
viewer.oncancel = event => { event.preventDefault(); closeOverlay() }
get("prev").onclick = () => step(-1)
get("next").onclick = () => step(1)
get("play").onclick = get("replay").onclick = replay
function changeHour(direction) {
  hour = (hour + direction + 12) % 12
  search.value = ""
  saveView()
  renderHour("")
}
get("earlierHour").onclick = () => changeHour(-1)
get("laterHour").onclick = () => changeHour(1)
document.addEventListener("keydown", event => {
  if (!loaded || info.open || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.target.closest?.("input, textarea, select, [contenteditable]")) return
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
  if (!viewer.open && view !== "missing") return
  event.preventDefault()
  const direction = event.key === "ArrowLeft" ? -1 : 1
  if (viewer.open) step(direction)
  else changeHour(direction)
})
for (const tab of tabs) tab.onclick = () => {
  if (view === tab.dataset.view) return
  view = tab.dataset.view
  if (view === "missing") hour = currentHour()
  search.value = ""
  saveView()
  render()
}
search.oninput = () => {
  saveView()
  render()
}
get("retry").onclick = load
window.addEventListener("hashchange", () => {
  restoreView()
  openLink()
})
window.addEventListener("pageshow", event => {
  if (event.persisted) restoreView()
})
restoreView()
if (view === "missing") saveView()
if (location.hash === "#about") openLink()
load()
