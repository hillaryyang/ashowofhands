import {paint, sketchpad} from "./ink.js"

const get = id => document.getElementById(id)
const clock = get("clock")
const face = get("face")
const info = get("info")
const regions = new Intl.DisplayNames(["en"], { type: "region" })
const dateFormat = new Intl.DateTimeFormat("en", {month:"long",year:"numeric", timeZone:"UTC"})
const localMinute = () => {
  const now = new Date()
  return now.getHours()*60+now.getMinutes()
}
const cycle = minute => (minute%720+720)%720
const time = minute => (Math.floor(cycle(minute)/60)||12)+":"+String(cycle(minute)%60).padStart(2,"0")
const dayMinute = minute => ((minute % 1440) + 1440) % 1440
const period = minute => dayMinute(minute) < 720 ? "am" : "pm"
const label = minute => time(minute)+" "+period(minute)
const storageKey = minute => "everyone:minute:"+cycle(minute)

let collection
let selected = localMinute()
let live = true
let drawing = false
let frame
let fast = null
let priorLive = true
let savedMinute

// The tab icon always shows the real time. Minutes nobody drew fall back to the 12:00 doodle.
// Pages can't see the tab bar's color, so dark mode stands in for it: light ink there, dark ink otherwise.
const icon = document.createElement("canvas")
icon.width = icon.height = 64
const iconLink = document.querySelector("link[rel=icon]")
const fallbackMinute = 0
const darkMode = matchMedia("(prefers-color-scheme: dark)")
let iconMinute
function updateIcon(minute) {
  if (!collection || minute === iconMinute) return
  iconMinute = minute
  const item = collection[cycle(minute)] ?? collection[fallbackMinute]
  if (!item) return
  paint(icon, item.strokes, Infinity, .075, darkMode.matches ? "#f4f1ea" : "#211f1b")
  iconLink.href = icon.toDataURL("image/png")
}
darkMode.addEventListener("change", () => { iconMinute = null; tick() })

const pad = sketchpad(face, strokes => {
  get("undo").disabled = !strokes.length
  get("save").disabled = !strokes.some(([xs]) => xs.length>=3)
})

function replay() {
  const item = collection?.[cycle(selected)]
  if (!item || drawing) return
  cancelAnimationFrame(frame)
  const strokes = item.strokes
  if (fast || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    paint(face,strokes)
    return
  }
  const last = strokes.at(-1)[2].at(-1)
  const duration = Math.min(2600, Math.max(800,last*.52))
  const start = performance.now()
  function step(now) {
    const elapsed = Math.max(now-start,0)
    paint(face,strokes,elapsed>=duration ? Infinity : last*elapsed/duration)
    if (elapsed<duration) frame=requestAnimationFrame(step)
  }
  frame=requestAnimationFrame(step)
}


// The drawing and the invitation stay visible. Only secondary controls fade.
let idleTimeout
function wake() {
  clearTimeout(idleTimeout)
  clock.classList.remove("idle")
  if (live && !drawing && !info.open) {
    idleTimeout = setTimeout(() => clock.classList.add("idle"), 5500)
  }
}

function render() {
  if (!collection || drawing) return
  cancelAnimationFrame(frame)
  const item = collection[cycle(selected)]
  get("loading").hidden = true
  get("browse").hidden = false
  get("blank").hidden = !!item
  face.hidden = !item
  get("credit").hidden = !item
  get("redraw").hidden = !item?.mine
  get("stage").setAttribute("aria-label",label(selected))
  if (!item) {
    get("digital").textContent = label(selected)
    return
  }

  face.setAttribute("aria-label","Replay sketch for "+label(selected))
  face.setAttribute("role","button")
  face.tabIndex = 0
  get("shown").textContent = label(selected)
  if (item.mine) {
    get("origin").textContent = "drawn by you"
  } else {
    const country = item.country ? regions.of(item.country)+", " : ""
    get("origin").textContent = (country + dateFormat.format(new Date(item.date))).toLowerCase()
  }
  replay()
}

function stopFast() {
  clearInterval(fast)
  fast = null
}

// The same sketch appears twice a day, but only the matching AM/PM is live.
function updateLiveState(now) {
  live = selected === now
  if (live && fast) stopFast()
  get("back").hidden = live
  wake()
}

function visit(minute) {
  stopFast()
  selected = dayMinute(minute)
  updateLiveState(localMinute())
  render()
}

function randomDrawing() {
  const minutes = Object.keys(collection).map(Number).filter(minute => minute !== cycle(selected))
  const minute = minutes[Math.floor(Math.random() * minutes.length)]
  visit(selected - cycle(selected) + minute)
}

function startFast() {
  if (!collection || fast || drawing || info.open) return
  function advance() {
    do { selected = dayMinute(selected + 1) } while (!collection[cycle(selected)])
    updateLiveState(localMinute())
    render()
  }
  fast = setInterval(advance, 250)
  advance()
}

function beginDrawing() {
  stopFast()
  priorLive = live
  live = false
  drawing = true
  savedMinute = selected
  cancelAnimationFrame(frame)
  wake()
  clock.classList.add("drawing")
  face.hidden = false
  face.removeAttribute("role")
  face.removeAttribute("tabindex")
  face.setAttribute("aria-label","Draw a clock showing "+label(savedMinute))
  for (const id of ["blank","credit","browse"]) get(id).hidden = true
  get("target").textContent = "draw "+label(savedMinute)
  get("target").hidden = false
  get("tools").hidden = false
  pad.begin()
}

function closeDrawing(saved) {
  drawing=false
  clock.classList.remove("drawing")
  get("target").hidden=true
  get("tools").hidden=true
  visit(saved || !priorLive ? savedMinute : localMinute())
}

get("save").onclick=()=>{
  const item={mine:true,strokes:pad.finish()}
  collection[cycle(savedMinute)]=item
  let persisted=true
  try {
    localStorage.setItem(storageKey(savedMinute),JSON.stringify(item))
  } catch {
    persisted=false
  }
  closeDrawing(true)
  iconMinute = null
  tick()
  if (!persisted) get("origin").textContent="Storage full or unavailable. Saved for this visit only."
}
get("cancel").onclick=()=>{pad.finish(); closeDrawing(false)}
get("undo").onclick=pad.undo
get("draw").onclick=get("redraw").onclick=beginDrawing
get("back").onclick = () => visit(localMinute())
get("prev").onclick = () => visit(selected - 1)
get("random").onclick = randomDrawing
get("next").onclick = () => visit(selected + 1)
face.onclick = () => {
  if (drawing) return
  if (fast) stopFast()
  replay()
}
// "fill in the rest" closes about and lands on a random minute nobody has drawn yet.
get("commission").onclick = () => {
  const gaps = []
  for (let minute = 0; minute < 720; minute++) if (!collection[minute]) gaps.push(minute)
  if (!gaps.length) return
  info.close()
  const halfDay = localMinute() >= 720 ? 720 : 0
  visit(halfDay + gaps[Math.floor(Math.random() * gaps.length)])
  get("draw").focus({preventScroll:true})
}
const examples = info.querySelectorAll("[data-minute], #commission")
get("about").onclick = () => {
  if (fast) stopFast()
  for (const example of examples) example.disabled = drawing || !collection
  info.showModal()
  wake()
}
for (const example of info.querySelectorAll("[data-minute]")) {
  example.onclick = () => {
    info.close()
    const halfDay = localMinute() >= 720 ? 720 : 0
    visit(halfDay + Number(example.dataset.minute))
    const target = face.hidden ? get("draw") : face
    target.focus({preventScroll:true})
  }
}
// Hover popups in about. "Some sketches were rather... interesting" peeks at a drawing the game
// couldn't recognize, one per word; 3:00 shows a grid of the many ways people drew it.
const peek = get("peek")
const peekFaces = peek.querySelector(".faces")
const peekWords = info.querySelectorAll(".oddword")
const loadJSON = path => fetch(path).then(r => r.json())
let oddities, threes
let peekFrame
let peekWord
function placePeek(word) {
  const box = word.getBoundingClientRect()
  const left = Math.min(Math.max(8, box.left + box.width/2 - peek.offsetWidth/2), innerWidth - peek.offsetWidth - 8)
  const above = box.top - peek.offsetHeight - 10
  peek.style.left = left + "px"
  peek.style.top = (above > 8 ? above : box.bottom + 10) + "px"
}
async function showPeek(word) {
  let items, caption
  if (word.hasAttribute("data-threes")) {
    threes ??= loadJSON("./threes.json")
    items = await threes
    caption = "a sampling"
  } else {
    oddities ??= loadJSON("./odd.json")
    const item = (await oddities)[word.dataset.odd]
    if (!item) return
    items = [item]
    const country = item.country ? regions.of(item.country)+", " : ""
    caption = (country + dateFormat.format(new Date(item.date))).toLowerCase()
  }
  for (const other of peekWords) other.setAttribute("aria-expanded", other === word)
  peekWord = word
  const columns = items.length > 1 ? 4 : 1
  peek.classList.toggle("many", items.length > 1)
  peek.style.setProperty("--columns", columns)
  peekFaces.replaceChildren(...items.map(() => {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = items.length > 1 ? 160 : 320
    return canvas
  }))
  peek.querySelector(".where").textContent = caption
  peek.hidden = false
  placePeek(word)
  cancelAnimationFrame(peekFrame)
  const canvases = [...peekFaces.children]
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach((item, i) => paint(canvases[i], item.strokes))
    return
  }
  const lasts = items.map(item => item.strokes.at(-1)[2].at(-1))
  const durations = lasts.map(last => Math.min(2200, Math.max(700, last*.5)))
  const start = performance.now()
  const step = now => {
    const elapsed = Math.max(now - start, 0)
    items.forEach((item, i) => {
      paint(canvases[i], item.strokes, elapsed >= durations[i] ? Infinity : lasts[i]*elapsed/durations[i], items.length > 1 ? .03 : undefined)
    })
    if (durations.some(d => elapsed < d)) peekFrame = requestAnimationFrame(step)
  }
  peekFrame = requestAnimationFrame(step)
}
function hidePeek() {
  cancelAnimationFrame(peekFrame)
  peek.hidden = true
  peekWord = null
  for (const word of peekWords) word.setAttribute("aria-expanded", false)
}
for (const word of peekWords) {
  word.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") showPeek(word) })
  word.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") hidePeek() })
  word.addEventListener("click", e => {
    e.preventDefault()
    if (peekWord === word && e.pointerType !== "mouse") hidePeek()
    else showPeek(word)
  })
  word.addEventListener("keyup", e => { if (e.key === "Tab") showPeek(word) })
  word.addEventListener("blur", hidePeek)
}
info.addEventListener("scroll", hidePeek)

// The about panel lives at #about, so reloading (or sharing the link) keeps it open.
info.onclose = () => {
  hidePeek()
  if (location.hash === "#about") history.replaceState(null, "", location.pathname + location.search)
  wake()
}
info.addEventListener("toggle", () => {
  if (info.open && location.hash !== "#about") history.replaceState(null, "", "#about")
})
if (location.hash === "#about") get("about").click()
info.addEventListener("click",event => {
  if (event.target !== info) return
  const rect = info.getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) info.close()
})

for (const event of ["pointermove","pointerdown","focusin"]) {
  window.addEventListener(event,wake,{passive:true})
}
window.addEventListener("keydown",event => {
  wake()
  if (drawing && (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault()
    pad.undo()
    return
  }
  if (info.open || !collection || event.ctrlKey || event.altKey || event.metaKey) return
  if (drawing) {
    if (event.key==="Escape") get("cancel").click()
    return
  }
  if (event.key==="Enter" && event.target===face) face.click()
  if (event.code==="Space") {
    if (event.target.matches("button:focus-visible") && !event.target.closest("#browse")) return
    event.preventDefault()
    if (!event.repeat) startFast()
  }
  if (event.key==="ArrowRight") get("next").click()
  if (event.key==="ArrowLeft") get("prev").click()
  if (event.key==="Escape") visit(localMinute())
})
window.addEventListener("keyup",event => {
  if (event.code==="Space" && fast) stopFast()
})
window.addEventListener("blur",() => { if (fast) stopFast() })

function tick() {
  if (!collection) return
  const minute = localMinute()
  updateIcon(minute)
  if (drawing) return
  if (!live && minute === selected) {
    updateLiveState(minute)
  } else if (live && minute !== selected) {
    selected = minute
    render()
  }
}
document.addEventListener("visibilitychange",tick)
setInterval(tick,500)

async function load() {
  const response=await fetch("./minutes.json")
  if (!response.ok) throw new Error("Sketch collection unavailable")
  collection=await response.json()
  for(let minute=0;minute<720;minute++) {
    try {
      if(collection[minute]) continue
      const item=JSON.parse(localStorage.getItem(storageKey(minute)))
      if(item?.mine && item.strokes?.length) collection[minute]=item
    } catch { /* The archive works even with browser storage disabled. */ }
  }
  visit(localMinute())
  updateIcon(localMinute())
  for (const example of examples) example.disabled = false
}
load().catch(()=>{
  get("loading").textContent="The sketches couldn’t load. Reload to try again."
})

