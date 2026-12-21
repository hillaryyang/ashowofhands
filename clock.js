import {paint, sketchpad, evenly} from "./ink.js"
import {submit, approvedHour, approvedIndex} from "./queue.js"
import {readHands} from "./hands.js"

const get = id => document.getElementById(id)
const clock = get("clock")
const face = get("face")
const info = get("info")
const intro = get("intro")
const regions = new Intl.DisplayNames(["en"], { type: "region" })
const dateFormat = new Intl.DateTimeFormat("en", {month:"long",year:"numeric", timeZone:"UTC"})
// Visitor drawings are recent, so they say the day too, as it was where you are.
const dayFormat = new Intl.DateTimeFormat("en", {month:"long",day:"numeric",year:"numeric"})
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

// A sketch in progress is remembered for this tab, so a reload comes back to the drawing
// screen with the same minute and the same lines.
const sketchKey = "everyone:sketching"
function rememberSketch(strokes) {
  try {
    if (drawing) sessionStorage.setItem(sketchKey, JSON.stringify({minute: savedMinute, strokes}))
  } catch { /* fine without storage */ }
}
function forgetSketch() {
  try { sessionStorage.removeItem(sketchKey) } catch { /* fine without storage */ }
}
// Tapping back sets an unfinished sketch aside instead of throwing it away. Drawing that
// minute again (in this tab) picks it up where it was left.
const asideKey = "everyone:setAside"
function setAside(minute, strokes) {
  try {
    if (strokes.some(([xs]) => xs.length)) sessionStorage.setItem(asideKey, JSON.stringify({minute, strokes}))
    else sessionStorage.removeItem(asideKey)
  } catch { /* fine without storage */ }
}
function sketchAside() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(asideKey))
    if (Number.isInteger(kept?.minute) && kept.strokes?.length) return kept
  } catch { /* fine without storage */ }
  return null
}
const pad = sketchpad(face, (strokes, canRestore = false, inStroke = false) => {
  // Dismiss the keyboard on edits without discarding the artist's name.
  if (document.activeElement === get("byName")) get("byName").blur()
  clock.classList.remove("signing"); if (clock.classList.contains("typing")) settleCard()
  if (!inStroke) rememberSketch(strokes)
  get("undo").disabled = inStroke || (!strokes.length && !canRestore)
  get("clear").disabled = inStroke || !strokes.length
  if (inStroke) {
    get("save").disabled = get("send").disabled = true
    return
  }
  updateFeedback(strokes)
})

// One short note about the sketch. Each kind of miss has a couple of lines, and which one
// shows depends on the time read, so it holds still until the drawing changes.
function drawingNote(guess, strokes) {
  if (!strokes.length) return ""
  if (guess.unread === "face") return "might be missing the circle"
  if (guess.unread) return strokes.length < 3
    ? "i can’t quite make out both hands"
    : ["i’ll need a second opinion...", "is this abstract art?"][strokes.length % 2]
  const delta = cycle(guess.minute - savedMinute + 360) - 360
  const off = Math.abs(delta)
  const read = time(guess.minute)
  const pick = (...lines) => lines[guess.minute % lines.length]
  const want = time(savedMinute)
  if (!off) return pick(read + " on the dot! you free twice a day?", read + " sharp!", read + " exactly. are you a clock?")
  if (guess.matches) return pick("close enough to " + want + ". see you in 12 hours?", want + "-ish...", "basically " + want + ". who can tell?")
  if (off <= 10) {
    const unit = off === 1 ? "minute" : "minutes"
    return delta < 0
      ? pick("this looks like " + read + ". a little early!", "i’m getting " + read + ". give it " + off + " " + unit)
      : pick("this looks like " + read + ". a little late!", read + ". running tardy?", read + ". was it the traffic?")
  }
  return pick("well, it'd be right at " + read,
              "a perfectly good " + read + ", unfortunately")
}

function updateFeedback(strokes) {
  const guess = readHands(strokes, savedMinute)
  get("save").disabled = get("send").disabled = !strokes.some(([xs]) => xs.length>=3)
  clock.classList.toggle("sketched", !get("save").disabled)
  const override = !get("save").disabled && !guess.matches
  get("target").textContent = "draw " + label(savedMinute)
  face.setAttribute("aria-label","Draw a clock showing " + label(savedMinute))
  get("notice").textContent = drawingNote(guess, strokes)
  get("save").textContent = get("send").textContent = override ? "send anyway →" : "submit →"
}

// Hints live behind the ink and are never part of the submitted strokes.
// The numerals are ordinary text in the site's own typeface, set like the captions.
const dial = get("dial")
for (let hour=1; hour<=12; hour++) {
  const angle = hour*Math.PI/6
  const tick = document.createElement("i")
  tick.style.transform = "rotate("+(hour*30+180)+"deg)"
  const numeral = document.createElement("span")
  numeral.style.left = 50+46.6*Math.sin(angle)+"%"
  numeral.style.top = 50-46.6*Math.cos(angle)+"%"
  numeral.textContent = hour
  dial.append(tick,numeral)
}
function setGuide(level) {
  get("paper").dataset.guide = level
  get("hint").textContent = ["show circle","show numbers","hide hints"][level]
}
get("hint").onclick = () => setGuide((Number(get("paper").dataset.guide)+1)%3)

// Approved visitor drawings, loaded an hour at a time. They fill the minutes nobody in
// Google's data drew and take the place of Google's drawing where there is one. When a
// minute has several, each visit to it picks one at random.
const approved = {}
const pendingHours = {}
function loadHour(hour) {
  if (approved[hour]) return Promise.resolve(approved[hour])
  return pendingHours[hour] ??= approvedHour(hour).then(minutes => {
    approved[hour] = minutes
    settlePending(hour, minutes)
    const current = cycle(selected)
    if (!collection[current] && minutes[current]?.length) render()
    return minutes
  }).finally(() => { delete pendingHours[hour] })
}
// Your own drawing shows as "pending review" from a copy kept in this browser. Once it has
// been approved it is in the public set, so the private copy goes away and you see what
// everyone else sees.
const lines = strokes => JSON.stringify(strokes.map(([xs, ys]) => [xs, ys]))
function settlePending(hour, minutes) {
  if (!collection) return
  let settled = false
  for (let minute = hour * 60; minute < hour * 60 + 60; minute++) {
    const own = collection[minute]
    if (!own?.mine || !minutes[minute]?.length) continue
    const mine = lines(own.strokes)
    if (!minutes[minute].some(item => lines(item.strokes) === mine)) continue
    delete collection[minute]
    try { localStorage.removeItem(storageKey(minute)) } catch { /* fine without storage */ }
    settled = true
  }
  if (settled) render()
}
let shownItem
// How many approved visitor drawings each minute has, from the public index: {"221": 2, …}.
let visitorCount = {}
// A visitor's drawing shows in place of Google's for the same minute.
function itemFor(minute) {
  const m = cycle(minute)
  const kept = collection[m]
  if (kept?.mine) return kept
  const hour = Math.floor(m / 60)
  // A minute Google covers only needs its hour's visitor drawings when the index lists one.
  if (!approved[hour] && (!kept || visitorCount[m])) loadHour(hour).catch(() => {})
  const choices = approved[hour]?.[m]
  return choices?.length ? choices[Math.floor(Math.random() * choices.length)] : kept
}

const steady = new WeakMap()
function replay() {
  const item = shownItem
  if (!item?.strokes?.length || drawing) return
  cancelAnimationFrame(frame)
  // Sketches made here play back at an even pace, however slowly they were drawn.
  if ((item.mine || item.visitor) && !steady.has(item)) steady.set(item, evenly(item.strokes))
  const strokes = steady.get(item) ?? item.strokes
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
  if (live && !drawing && !info.open && !intro.open) {
    idleTimeout = setTimeout(() => clock.classList.add("idle"), 5500)
  }
}

// One short line under a visitor's own drawing.
const mineLabel = item => !item.status ? "saved in this browser only"
  : item.status === "waiting for review" ? "pending review" // saved before the wording changed
  : item.status

// When the page opens on a random drawing because nobody drew the real minute, `arrival`
// holds the minute it landed on. A small invitation to draw the real minute shows under the
// caption until the visitor moves.
let arrival = null
function showArrival() {
  if (selected !== arrival || drawing) arrival = null
  get("arrival").hidden = arrival === null
  if (arrival !== null) get("missed").textContent = `nobody’s drawn ${label(localMinute())},`
}
get("drawNow").onclick = () => beginDrawing(localMinute())
function render() {
  if (!collection || drawing) return
  showArrival()
  cancelAnimationFrame(frame)
  const item = shownItem = itemFor(selected)
  get("loading").hidden = true
  get("browse").hidden = false
  get("blank").hidden = !!item
  clock.classList.toggle("empty", !item)
  get("caption").hidden = false
  get("hm").textContent = time(selected)
  get("period").textContent = " " + period(selected)
  showSeconds()
  face.hidden = !item
  get("credit").hidden = !item
  get("redraw").hidden = get("another").hidden = !item?.mine
  clock.classList.toggle("mine", !!item?.mine)
  get("stage").setAttribute("aria-label",label(selected))
  if (!item) return

  face.setAttribute("aria-label","Replay sketch for "+label(selected))
  face.setAttribute("role","button")
  face.tabIndex = 0
  // Who drew it goes on its own line above, when there's anyone to name.
  const signed = [item.name, item.place].filter(Boolean).join(" · ").toLowerCase()
  get("byline").textContent = ""
  if (item.mine) {
    // Your own drawing: your name if you gave one, otherwise just you.
    get("origin").textContent = item.name ? signed : "drawn by you!" + (signed && " · " + signed)
    get("stamp").textContent = mineLabel(item)
  } else if (item.visitor) {
    get("byline").textContent = signed
    get("origin").textContent = "visitor drawing, " + dayFormat.format(new Date(item.date)).toLowerCase()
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
  showSeconds()
  wake()
}

// A navigation cancels a pending draw request. Automatic clock ticks don't.
let navigation = 0
function visit(minute) {
  navigation++
  stopFast()
  selected = dayMinute(minute)
  updateLiveState(localMinute())
  render()
}

function randomDrawing() {
  const minutes = []
  for (let minute = 0; minute < 720; minute++) if (hasDrawing(minute) && minute !== cycle(selected)) minutes.push(minute)
  const minute = minutes[Math.floor(Math.random() * minutes.length)]
  visit(selected - cycle(selected) + minute)
}

const hasDrawing = minute => !!(collection[cycle(minute)] || approved[Math.floor(cycle(minute)/60)]?.[cycle(minute)]?.length)
function startFast(direction = 1) {
  if (!collection || fast || drawing || info.open) return
  navigation++
  function advance() {
    let steps = 0
    do { selected = dayMinute(selected + direction) } while (!hasDrawing(selected) && ++steps < 720)
    updateLiveState(localMinute())
    render()
  }
  fast = setInterval(advance, 250)
  advance()
}

function beginDrawing(minute = selected) {
  navigation++
  stopFast()
  priorLive = live
  live = false
  drawing = true
  savedMinute = minute
  cancelAnimationFrame(frame)
  wake()
  clock.classList.add("drawing")
  face.hidden = false
  face.removeAttribute("role")
  face.removeAttribute("tabindex")
  for (const id of ["caption","browse"]) get(id).hidden = true
  clock.classList.remove("empty")
  get("cancel").hidden = false
  get("tools").hidden = false
  get("stage").setAttribute("aria-label", "Drawing a clock")
  setGuide(0)
  clock.classList.remove("signing"); if (clock.classList.contains("typing")) settleCard()
  // Whoever drew here last is probably drawing again.
  try {
    const last = JSON.parse(localStorage.getItem("everyone:signature")) || {}
    get("byName").value = last.name || ""
  } catch { /* fine without storage */ }
  pad.begin()
  const aside = sketchAside()
  if (aside && cycle(aside.minute) === cycle(minute)) {
    // From here on it is the sketch in progress again.
    try { sessionStorage.removeItem(asideKey) } catch { /* fine without storage */ }
    pad.restore(aside.strokes)
  }
  get("target").focus({preventScroll:true})
}

function closeDrawing(saved) {
  clock.classList.remove("signing"); if (clock.classList.contains("typing")) settleCard()
  forgetSketch()
  drawing=false
  clock.classList.remove("drawing")
  get("cancel").hidden=true
  get("tools").hidden=true
  visit(saved ? savedMinute : priorLive ? localMinute() : selected)
}

// Desktop opens the signature card separately. Phones show it under the sketch.
const touchScreen = matchMedia("(hover: none)")
get("save").onclick=()=>{
  clock.classList.add("signing")
  // On phones, only open the keyboard if they actually want to add a name.
  if (!touchScreen.matches) get("byName").focus({preventScroll:true})
}

const card = document.querySelector(".signature")
const paper = get("paper")
let lifted = 0
let layoutWidth = 0
let positionFrame, settleTimer, keyboardTimer

// Some keyboards resize the page, others pan a smaller visible window over it.
// Measure what is still covered *after* the browser has moved the page.
function fitCard() {
  const view = window.visualViewport
  if (layoutWidth !== innerWidth) {
    // A rotation needs a new layout, unlike a height-only keyboard resize.
    clock.style.minHeight = paper.style.width = ""
    layoutWidth = innerWidth
  }
  const visibleBottom = view ? view.offsetTop + view.height : innerHeight
  const originalBottom = card.getBoundingClientRect().bottom + lifted
  lifted = Math.max(0, Math.ceil(originalBottom + 12 - visibleBottom))
  clock.style.transform = lifted ? `translateY(-${lifted}px)` : ""
}
function scheduleFit() {
  cancelAnimationFrame(positionFrame)
  positionFrame = requestAnimationFrame(fitCard)
}
function settleCard() {
  clearTimeout(settleTimer)
  clearTimeout(keyboardTimer)
  cancelAnimationFrame(positionFrame)
  for (const target of [window, window.visualViewport]) {
    target?.removeEventListener("resize", scheduleFit)
    target?.removeEventListener("scroll", scheduleFit)
  }
  clock.classList.remove("typing")
  lifted = 0
  clock.style.transform = clock.style.minHeight = paper.style.width = ""
}
card.addEventListener("focusin", event => {
  if (event.target !== get("byName") || !touchScreen.matches) return
  clearTimeout(settleTimer)
  if (clock.classList.contains("typing")) return
  // Keep the original canvas size even when the keyboard changes viewport units.
  layoutWidth = innerWidth
  clock.style.minHeight = clock.getBoundingClientRect().height + "px"
  paper.style.width = paper.getBoundingClientRect().width + "px"
  clock.classList.add("typing")
  for (const target of [window, window.visualViewport]) {
    target?.addEventListener("resize", scheduleFit)
    target?.addEventListener("scroll", scheduleFit)
  }
  scheduleFit()
  // Safari can finish its automatic scroll after the last viewport event.
  keyboardTimer = setTimeout(scheduleFit, 450)
})
card.addEventListener("focusout", event => {
  if (event.target !== get("byName") || !clock.classList.contains("typing")) return
  // Keep submit under the finger between pointerdown and click.
  settleTimer = setTimeout(settleCard, 350)
})
card.onsubmit=event=>{
  event.preventDefault()
  if (!drawing || !collection || get("send").disabled || getComputedStyle(card).visibility !== "visible") return
  const minute=cycle(savedMinute)
  const by={name:get("byName").value.trim().slice(0,24)}
  try { localStorage.setItem("everyone:signature",JSON.stringify(by)) } catch { /* fine without storage */ }
  const item={mine:true,strokes:pad.finish(),status:sending,id:newId(),...by}
  collection[minute]=item
  const persisted=keep(minute,item)
  closeDrawing(true)
  if (!persisted) get("origin").textContent="Storage full or unavailable. Saved for this visit only."
  send(minute,item)
}
const sending="sending…", unsent="couldn’t send. saved in this browser only"
// crypto.randomUUID is missing on older phones and on plain http pages.
const newId=()=>crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("")
const inFlight=new WeakSet()
function keep(minute,item) {
  try { localStorage.setItem(storageKey(minute),JSON.stringify(item)); return true } catch { return false }
}
function send(minute,item) {
  inFlight.add(item)
  return submit(minute,item.strokes,{name:item.name},item.id).then(
    ()=>{ item.status="pending review" },
    ()=>{ item.status=unsent },
  ).finally(()=>{
    inFlight.delete(item)
    keep(minute,item)
    if (collection[cycle(selected)]===item && !drawing) get("stamp").textContent=mineLabel(item)
  })
}
// A drawing that never reached the queue (no signal, or the tab closed mid-send) is still
// in this browser. Try it again on a later visit and when the connection comes back.
let resending=false
async function resend() {
  if (!collection || resending) return
  resending=true
  try {
    for (let minute=0;minute<720;minute++) {
      const item=collection[minute]
      if (!item?.mine || inFlight.has(item) || (item.status!==sending && item.status!==unsent)) continue
      if (!item.id) { item.id=newId(); keep(minute,item) }
      await send(minute,item)
    }
  } finally { resending=false }
}
window.addEventListener("online",resend)
get("cancel").onclick=()=>{setAside(savedMinute, pad.finish()); closeDrawing(false)}
get("undo").onclick=pad.undo
get("clear").onclick=pad.clear
get("draw").onclick=get("redraw").onclick=()=>beginDrawing()
get("back").onclick = () => visit(localMinute())
function holdable(button, direction) {
  let timer, held = false
  const release = () => {
    clearTimeout(timer)
    if (held && fast) stopFast()
  }
  button.addEventListener("pointerdown", e => {
    if (e.button !== 0) return
    held = false
    timer = setTimeout(() => { held = true; startFast(direction) }, 380)
  })
  for (const type of ["pointerup","pointerleave","pointercancel"]) button.addEventListener(type, release)
  button.addEventListener("contextmenu", e => e.preventDefault())
  button.onclick = () => {
    if (held) { held = false; return }
    visit(selected + direction)
  }
}
holdable(get("prev"), -1)
holdable(get("next"), 1)
get("random").onclick = randomDrawing
face.onclick = () => {
  if (drawing) return
  if (fast) stopFast()
  replay()
}
// Weight each minute by its distance to the nearest drawing. A five-minute gap
// gets weights 1, 2, 3, 2, 1, even when it crosses 12:00 (hasDrawing wraps).
function randomMissingMinute() {
  const choices = []
  let total = 0
  for (let m = 0; m < 720; m++) {
    if (hasDrawing(m)) continue
    let distance = 1
    while (distance < 360 && !hasDrawing(m - distance) && !hasDrawing(m + distance)) distance++
    total += distance
    choices.push({minute: m, limit: total})
  }
  const pick = Math.random() * total
  return choices.find(choice => pick < choice.limit)?.minute
}

// The welcome card offers the real minute first, then the minute it named.
// Recheck the chosen hour before offering a gap. A visitor may have filled it.
async function pickGap(button) {
  if (!collection || drawing || button.disabled) return
  stopFast()
  const start = navigation
  const dialog = button.closest("dialog")
  button.disabled = true
  const named = button.id === "introDraw" ? introMissing : null
  // The other draw buttons go back to a sketch that was set aside, if its minute is still free.
  const aside = sketchAside()
  const wanted = button.id === "introDraw" ? [localMinute(), named].filter(minute => minute !== null).map(cycle)
    : aside ? [cycle(aside.minute)] : []
  try {
    while (true) {
      const m = wanted.shift() ?? randomMissingMinute()
      if (m === undefined) break
      if (hasDrawing(m)) continue
      // Keep sketching available offline, as with the inline invitation.
      await loadHour(Math.floor(m / 60)).catch(() => {})
      if (drawing || fast) return
      if (navigation !== start || (dialog ? !dialog.open : info.open || intro.open)) return
      if (hasDrawing(m)) continue
      const now = localMinute()
      const minute = named !== null && m === cycle(named) && m !== cycle(now) ? named : (now >= 720 ? 720 : 0) + m
      // Close in the same frame that clears the clock and opens the sketchpad.
      dialog?.close()
      beginDrawing(minute)
      return
    }
    get("introDraw").hidden = true
    get("drawRandom").hidden = true
    get("commission").title = "Every minute has a drawing!"
  } finally {
    button.disabled = false
  }
}
for (const button of [get("drawRandom"), get("commission"), get("introDraw"), get("another")]) {
  button.onclick = () => pickGap(button)
}
const examples = info.querySelectorAll("[data-minute], #commission")
get("about").onclick = () => {
  navigation++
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
// A time nobody drew well shows the closest attempts.
const peek = get("peek")
const peekFaces = peek.querySelector(".faces")
const peekWords = info.querySelectorAll(".oddword")
const loadJSON = path => fetch(path).then(r => r.json())
let oddities, threes, misses
let peekFrame
let peekWord
// The popup lives inside the about box: it stays clear of the box's edges and scrolls
// along with the text, above its word when there is room and below it otherwise.
function placePeek(word) {
  const box = info.getBoundingClientRect(), at = word.getBoundingClientRect(), edge = 14
  const x = at.left + at.width/2 - peek.offsetWidth/2 - box.left - info.clientLeft
  const y = at.top - box.top - info.clientTop
  const above = y - peek.offsetHeight - 10
  peek.style.left = Math.min(Math.max(edge, x), info.clientWidth - peek.offsetWidth - edge) + "px"
  peek.style.top = info.scrollTop + (above >= edge ? above : y + at.height + 10) + "px"
}
async function showPeek(word) {
  let items, caption
  if (word.hasAttribute("data-threes")) {
    threes ??= loadJSON("./threes.json")
    items = await threes
    caption = "a sampling"
  } else if (word.dataset.miss) {
    // Times nobody drew well show the four closest attempts instead.
    misses ??= loadJSON("./misses.json")
    items = (await misses)[word.dataset.miss]
    if (!items) return
    caption = `some ${word.textContent.trim()}s`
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
// A finger has no hover: tapping a word opens its popup. It closes on a tap on that word,
// on another word, or anywhere else, and it stays (moving with the text) while you scroll.
let byTouch = false
info.addEventListener("pointerdown", e => { byTouch = e.pointerType !== "mouse" }, true)
// A tap away from the words puts an open popup away; otherwise a tap outside the box closes it.
info.addEventListener("click", e => {
  if (peekWord && !e.target.closest?.(".oddword")) { hidePeek(); return }
  if (e.target !== info) return
  const box = info.getBoundingClientRect()
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) info.close()
})
for (const word of peekWords) {
  word.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") showPeek(word) })
  word.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") hidePeek() })
  word.addEventListener("click", e => {
    e.preventDefault()
    if (peekWord === word && byTouch) hidePeek()
    else showPeek(word)
  })
  word.addEventListener("keyup", e => { if (e.key === "Tab") showPeek(word) })
  word.addEventListener("blur", hidePeek)
}
info.addEventListener("scroll", () => { if (!byTouch) hidePeek() })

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
  const typing = event.target instanceof HTMLInputElement
  if (drawing && !typing && (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault()
    pad.undo()
    return
  }
  if (intro.open || info.open || !collection || event.ctrlKey || event.altKey || event.metaKey) return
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
  if (event.key==="ArrowRight" || event.key==="ArrowLeft") {
    const direction = event.key==="ArrowRight" ? 1 : -1
    if (!event.repeat) visit(selected + direction)
    else if (!fast) startFast(direction)
  }
  if (event.key==="Escape") visit(localMinute())
})
window.addEventListener("keyup",event => {
  if ((event.code==="Space" || event.key==="ArrowRight" || event.key==="ArrowLeft") && fast) stopFast()
})
window.addEventListener("blur",() => { if (fast) stopFast() })

function showSeconds() {
  get("seconds").textContent = live && !drawing ? ":" + String(new Date().getSeconds()).padStart(2,"0") : ""
}

function tick() {
  showSeconds()
  if (!collection || drawing) return
  const minute = localMinute()
  // An automatic placeholder follows real time even after the intro closes. While a card
  // that named a missing minute is open, the sketch beside it stays put.
  if (arrival !== null) {
    if (!hasDrawing(minute) || (intro.open && introMissing !== null)) {
      showArrival()
      return
    }
    arrival = null
    selected = minute
    updateLiveState(minute)
    render()
    return
  }
  // Keep a sketch beside the welcome card when the live clock reaches a gap.
  if (intro.open && live && minute !== selected && !hasDrawing(minute)) {
    arrival = selected
    updateLiveState(minute)
    showArrival()
  } else if (!live && minute === selected) {
    updateLiveState(minute)
  } else if (live && minute !== selected) {
    selected = minute
    render()
  }
}
document.addEventListener("visibilitychange",tick)
setInterval(tick,500)

// Remember the introduction after dismissal. Direct links and restored sketches
// go straight to their destination and leave the intro for a regular visit.
const introKey = "everyone:introSeen"
// When nobody drew the real minute, the card says so and offers that minute. The card is
// written once as it opens and doesn't change while someone is reading it.
let introMissing = null
function writeIntro() {
  const now = localMinute()
  if (hasDrawing(now)) return
  introMissing = now
  get("introEnd").textContent = " (which is why the clock's wrong right now)"
  get("introInvite").textContent = `so, i'd love to commission you to draw our missing ${label(now)}. your sketch could end up telling the time here twice a day :)`
  get("introDraw").textContent = "draw it!"
}
function showIntro() {
  try {
    if (!new URLSearchParams(location.search).has("intro") && localStorage.getItem(introKey)) return
  } catch { /* The clock also works without storage. */ }
  writeIntro()
  intro.showModal()
  wake()
}
intro.onclose = () => {
  try { localStorage.setItem(introKey, "1") } catch { /* private browsing */ }
  wake()
}
get("introClose").onclick = get("introView").onclick = () => intro.close()
intro.addEventListener("click", event => {
  if (event.target !== intro) return
  const box = intro.getBoundingClientRect()
  if (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom) intro.close()
})

function openDrawLink() {
  if (location.hash !== "#draw" || !collection) return
  history.replaceState(null, "", location.pathname + location.search)
  if (info.open) info.close()
  if (intro.open) intro.close()
  if (!drawing) get("drawRandom").click()
}
window.addEventListener("hashchange",openDrawLink)

// Find which minutes have approved visitor drawings, then fetch just those hours.
async function loadApproved() {
  const index = visitorCount = await approvedIndex()
  const hours = new Set(Object.keys(index).filter(minute => index[minute] > 0).map(minute => Math.floor(minute/60)))
  await Promise.all([...hours].map(hour => loadHour(hour)))
}

// The minute named in a ?at=4:35 link (am or pm may follow), or null. Without am or pm it
// lands in whichever half of the day it is now.
function linkedMinute() {
  let text = null
  try { text = new URLSearchParams(location.search).get("at") } catch { /* no link */ }
  const parts = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i.exec((text || "").trim())
  if (!parts) return null
  const hour = Number(parts[1]), minute = Number(parts[2])
  if (hour < 1 || hour > 12 || minute > 59) return null
  const half = parts[3] ? (parts[3].toLowerCase() === "pm" ? 720 : 0) : (localMinute() >= 720 ? 720 : 0)
  return half + hour % 12 * 60 + minute
}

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
  // Approved visitor drawings count from the start, for the opening pick, "random", and
  // fast-forward. Don't hold the page up for them for long.
  await Promise.race([loadApproved().catch(() => {}), new Promise(done => setTimeout(done, 1500))])
  // A link such as ?at=4:35 opens straight on that minute. Otherwise open on the real time
  // when someone drew it, or on a random drawing rather than an empty minute, and stay
  // there until the visitor moves.
  const now = localMinute()
  const at = linkedMinute()
  if (at !== null) {
    await loadHour(Math.floor(cycle(at) / 60)).catch(() => {})
    visit(at)
  } else if (hasDrawing(now)) visit(now)
  else {
    randomDrawing()
    if (!drawing) { arrival = selected; showArrival() }
  }
  get("drawRandom").disabled = false
  for (const example of examples) example.disabled = false
  resend()
  // A sketch resumed after a reload is already on screen; leaving it goes back to
  // whatever the clock would have opened on.
  if (drawing) { priorLive = live; return }
  if (location.hash === "#draw") openDrawLink()
  else if (!info.open && at === null) showIntro()
}
// Back to a sketch that was in progress before a reload, straight away, without waiting
// for the drawings to load or showing the clock first.
try {
  const kept = JSON.parse(sessionStorage.getItem(sketchKey))
  if (Number.isInteger(kept?.minute)) {
    get("loading").hidden = true
    beginDrawing(kept.minute)
    pad.restore(kept.strokes)
  }
} catch { /* fine without storage */ }
document.documentElement.classList.remove("resuming")
load().catch(()=>{
  get("loading").textContent="The sketches couldn’t load. Reload to try again."
})

