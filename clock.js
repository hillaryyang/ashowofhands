import {info, originalCredit, showProgress} from "./about.js"
import {paint, sketchpad, evenly} from "./ink.js?v=2"
import {submit, approvedHour, approvedIndex, galleryDrawings, drawingId, setVisitorCredit} from "./queue.js?v=credit6"
import {readHands} from "./hands.js"

const get = id => document.getElementById(id)
// In-app browsers on iPhones (X, Instagram and the like) cover the bottom of the page with
// their own toolbar. The drawing screen keeps its send button clear of it (see clock.css).
{
  const agent = navigator.userAgent
  const named = /Twitter|Instagram|FBAN|FBAV|LinkedInApp|Snapchat|musical_ly|Bytedance|TikTok|Line\//.test(agent)
  if (/iPhone|iPod/.test(agent) && !navigator.standalone && (named || !/Safari\//.test(agent))) {
    document.documentElement.classList.add("inapp")
  }
}
const clock = get("clock")
const face = get("face")
const intro = get("intro")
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
let originalMinutes
let minutesRemaining
let selected = localMinute()
let live = true
let drawing = false
let frame
let fast = null
let priorLive = true
let savedMinute

// Keep the signature with its sketch, including an intentionally blank name.
const sketchKey = "everyone:sketching"
let activeDraft
function saveDraft() {
  if (!activeDraft) return
  activeDraft.name = get("byName").value
  try { sessionStorage.setItem(sketchKey, JSON.stringify(activeDraft)) } catch { /* fine without storage */ }
}
get("byName").addEventListener("input", saveDraft)
function rememberSketch(strokes) {
  if (!drawing) return
  activeDraft = {minute:savedMinute, strokes}
  saveDraft()
}
function forgetSketch() {
  activeDraft = null
  try { sessionStorage.removeItem(sketchKey) } catch { /* fine without storage */ }
}
// Tapping back sets an unfinished sketch aside instead of throwing it away. Drawing that
// minute again (in this tab) picks it up where it was left.
const asideKey = "everyone:setAside"
function savedDrafts() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(asideKey))
    // Older versions stored just the latest draft.
    return (Array.isArray(stored) ? stored : [stored])
      .filter(draft => Number.isInteger(draft?.minute) && Array.isArray(draft.strokes) && draft.strokes.length)
  } catch {
    return []
  }
}
function setAside(minute, strokes, name) {
  try {
    const drafts = savedDrafts().filter(draft => cycle(draft.minute) !== cycle(minute))
    if (strokes.some(([xs]) => xs.length)) drafts.push({minute, strokes, name})
    if (drafts.length) sessionStorage.setItem(asideKey, JSON.stringify(drafts))
    else sessionStorage.removeItem(asideKey)
  } catch { /* fine without storage */ }
}
function sketchAside(minute) {
  const drafts = savedDrafts()
  return minute === undefined ? drafts.at(-1) : drafts.find(draft => cycle(draft.minute) === cycle(minute))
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
  const action = override ? "send anyway" : "submit"
  for (const label of clock.querySelectorAll(".submitLabel")) label.textContent = action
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
function loadHour(hour, refresh = false) {
  if (!refresh && approved[hour]) return Promise.resolve(approved[hour])
  return pendingHours[hour] ??= approvedHour(hour).then(minutes => {
    const current = cycle(selected)
    const waiting = !collection[current] && !approved[hour]?.[current]?.length
    approved[hour] = minutes
    settlePending(minutes)
    if (Object.values(minutes).some(items => items.length)) get("random").disabled = false
    if (waiting && minutes[current]?.length) render()
    return minutes
  }).finally(() => { delete pendingHours[hour] })
}
// A reviewer can change both the name and the time. The public drawing keeps
// the original strokes, including pen timing, even for a gallery-only pick.
const pendingReviews = new Map()
const lines = strokes => JSON.stringify(strokes.map(([xs, ys]) => [xs, ys]))
function settlePending(minutes, galleryOnly = false) {
  if (!pendingReviews.size) return
  const published = new Set(Object.values(minutes).flat().map(item => JSON.stringify(item.strokes)))
  for (const [minute, ink] of pendingReviews) {
    const own = collection[minute]
    // Older same-minute approvals may have been retimed.
    if (!published.has(ink)) {
      if (galleryOnly || !minutes[minute]?.some(item => lines(item.strokes) === lines(own.strokes))) continue
    }
    pendingReviews.delete(minute)
    delete collection[minute]
    try {
      const key = storageKey(minute)
      const stored = JSON.parse(localStorage.getItem(key))
      if (stored?.id === own.id && JSON.stringify(stored?.strokes) === ink) localStorage.removeItem(key)
    } catch { /* fine without storage */ }
    if (shownItem === own) render()
  }
}
let shownItem
let linkedDrawing
// How many approved visitor drawings each minute has, from the public index: {"221": 2, …}.
let visitorCount = {}
// A visitor's drawing shows in place of Google's for the same minute.
function itemFor(minute) {
  const m = cycle(minute)
  if (linkedDrawing?.minute === m) return linkedDrawing.item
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

// The gallery shortcut belongs to the confirmation, not later visits to this minute.
let confirmation
function showSubmissionLinks(item) {
  if (item !== confirmation) confirmation = null
  get("submissionLinks").hidden = !item?.mine
  // Reserve the gallery link's space until the send finishes.
  get("seeGallery").hidden = !confirmation || (item.status !== sending && item.status !== "pending review")
  get("seeGallery").style.visibility = item?.status === sending ? "hidden" : ""
  clock.classList.toggle("sending", item?.status === sending)
}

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
function render(picked) {
  if (!collection || drawing) return
  showArrival()
  cancelAnimationFrame(frame)
  const item = shownItem = picked ?? itemFor(selected)
  get("browse").hidden = false
  get("blank").hidden = !!item
  clock.classList.toggle("empty", !item)
  get("caption").hidden = false
  get("hm").textContent = time(selected)
  get("period").textContent = " " + period(selected)
  showSeconds()
  face.hidden = !item
  get("credit").hidden = !item
  get("redraw").hidden = !item?.mine
  showSubmissionLinks(item)
  clock.classList.toggle("mine", !!item?.mine)
  get("stamp").textContent = item?.mine ? mineLabel(item) : ""
  get("stage").setAttribute("aria-label",label(selected))
  if (!item) return

  face.setAttribute("aria-label","Replay sketch for "+label(selected))
  face.setAttribute("role","button")
  face.tabIndex = 0
  if (item.mine && !item.date) {
    // Earlier versions didn't record when the local sketch was submitted.
    const signed = [item.name, item.place].filter(Boolean).join(" · ")
    get("origin").textContent = item.name ? signed : "drawn by you!" + (signed && " · " + signed)
  } else if (item.visitor || item.mine) {
    setVisitorCredit(get("origin"), item)
  } else {
    get("origin").textContent = originalCredit(item)
  }
  // Keep the finished sketch on screen after submit. Tapping it still replays it.
  if (item === confirmation) paint(face, item.strokes)
  else replay()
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
function visit(minute, picked) {
  navigation++
  stopFast()
  selected = dayMinute(minute)
  updateLiveState(localMinute())
  render(picked)
}

function randomDrawing() {
  // Pick from public clock entries directly. A pending sketch on this device
  // can otherwise take precedence over the published drawing at the same time.
  const choices = []
  for (const hour of Object.values(approved)) {
    for (const [minute, items] of Object.entries(hour)) {
      if (Number(minute) !== cycle(selected) && items.length) choices.push([Number(minute), items])
    }
  }
  if (!choices.length) return false
  const [minute, items] = choices[Math.floor(Math.random() * choices.length)]
  const item = items[Math.floor(Math.random() * items.length)]
  visit(selected - cycle(selected) + minute, item)
  return true
}

function showRandomArrival() {
  if (!randomDrawing()) return false
  if (!drawing) {
    arrival = selected
    showArrival()
  }
  return true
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

function beginDrawing(minute = selected, draft = sketchAside(minute)) {
  navigation++
  stopFast()
  priorLive = live
  live = false
  drawing = true
  savedMinute = minute
  history.replaceState({draftMinute: minute}, "")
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
  let last
  try { last = JSON.parse(localStorage.getItem("everyone:signature")) } catch { /* fine without storage */ }
  get("byName").value = draft?.name ?? last?.name ?? ""
  pad.begin()
  if (draft) {
    // From here on it is the sketch in progress again.
    setAside(minute, [])
    pad.restore(draft.strokes)
  }
  if (!clock.classList.contains("starting")) get("target").focus({preventScroll:true})
}

function closeDrawing(saved) {
  clock.classList.remove("signing"); if (clock.classList.contains("typing")) settleCard()
  forgetSketch()
  drawing=false
  clock.classList.remove("drawing")
  get("cancel").hidden=true
  get("tools").hidden=true
  if (saved) {
    // The confirmation belongs to this submission, even after "draw another".
    linkedDrawing = null
    history.replaceState(null, "", "?at=" + time(savedMinute) + period(savedMinute))
  } else history.replaceState(null, "")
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
  const item={mine:true,strokes:pad.finish(),status:sending,id:newId(),date:new Date().toISOString(),...by}
  confirmation = item
  pendingReviews.delete(minute)
  collection[minute]=item
  keep(minute,item)
  closeDrawing(true)
  send(minute,item)
}
const sending="sending…", unsent="couldn’t send. saved in this browser only"
const retryInTab = "couldn’t send. keep this page open to retry"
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
    if (collection[minute] !== item) return
    if (item.status === "pending review") pendingReviews.set(minute, JSON.stringify(item.strokes))
    if (!keep(minute,item) && item.status === unsent) item.status = retryInTab
    if (shownItem === item && !drawing) {
      get("stamp").textContent = mineLabel(item)
      showSubmissionLinks(item)
    }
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
      if (!item?.mine || inFlight.has(item) || ![sending, unsent, retryInTab].includes(item.status)) continue
      if (!item.id) { item.id=newId(); keep(minute,item) }
      await send(minute,item)
    }
  } finally { resending=false }
}
window.addEventListener("online", () => {
  resend()
  if (pendingReviews.size) loadApproved(true).catch(() => {})
})
get("cancel").onclick=()=>{
  const original = linkedMinute()
  const fromGrid = new URLSearchParams(location.search).get("from") === "missing" &&
    original !== null && cycle(original) === cycle(savedMinute)
  const grid = new URL("./gallery?view=missing&hour=" + Math.floor(cycle(savedMinute) / 60), location.href)
  // Return to the actual grid entry, including its filter and scroll position.
  // Direct links opened in a fresh tab still need the explicit destination.
  // Links copied before the address was shortened still end in .html.
  if (fromGrid && document.referrer.replace("/gallery.html?", "/gallery?") === grid.href && history.length > 1) {
    history.back()
    return
  }
  setAside(savedMinute, pad.finish(), get("byName").value)
  if (fromGrid) {
    forgetSketch()
    location.replace(grid)
  } else {
    closeDrawing(false)
  }
}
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

// Honor the minute named on the welcome button, even across a minute change.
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
  const wanted = button.id === "introDraw" ? [named, localMinute()].filter(minute => minute !== null).map(cycle)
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
  if (originalMinutes) refreshProgress().catch(() => {})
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
// The about panel lives at #about, so reloading (or sharing the link) keeps it open.
info.onclose = () => {
  if (location.hash === "#about") history.replaceState(history.state, "", location.pathname + location.search)
  wake()
}
info.addEventListener("toggle", () => {
  if (info.open && location.hash !== "#about") history.replaceState(history.state, "", "#about")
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
  if (clock.classList.contains("starting") || intro.open || info.open || !collection || event.ctrlKey || event.altKey || event.metaKey) return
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
// The key changed once, with the gallery update, so earlier visitors see the new card one time.
const introKey = "everyone:introSeen:gallery"
// Offer the real minute when it's free. Keep the copy steady while someone is reading it.
let introMissing = null
function writeIntro() {
  if (minutesRemaining === 0) {
    get("introDraw").hidden = true
    return
  }
  const now = localMinute()
  if (hasDrawing(now) || visitorCount[cycle(now)]) return
  introMissing = now
  get("introCommission").hidden = true
  get("introPick").hidden = false
  get("introTime").textContent = label(now).replace(" ", "\u00a0")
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
function rememberIntro() {
  try { localStorage.setItem(introKey, "1") } catch { /* private browsing */ }
}
intro.onclose = () => {
  rememberIntro()
  wake()
}
get("introClose").onclick = get("introView").onclick = () => intro.close()
// A link in the card leaves the card up until the next page replaces this one, so the
// bare clock never flashes in between. The card is put away as the page is hidden, for
// when Back brings this page out of the browser's cache.
let leavingByLink = false
for (const link of intro.querySelectorAll("a")) link.onclick = () => { rememberIntro(); leavingByLink = true }
window.addEventListener("pagehide", () => {
  if (leavingByLink && intro.open) intro.close()
  leavingByLink = false
})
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
  if (drawing) return
  const at = linkedMinute()
  if (at === null) return pickGap(get("drawRandom"))
  else if (!hasDrawing(at) && !visitorCount[cycle(at)]) beginDrawing(at)
}
window.addEventListener("hashchange",openDrawLink)

// Count distinct minutes added beyond the original set. Neither extra drawings
// at an existing time nor a browser's pending sketches fill a new gap.
async function refreshProgress() {
  const index = await approvedIndex()
  const added = Object.keys(index).filter(m => index[m] > 0 && !originalMinutes.has(m)).length
  const remaining = 720 - originalMinutes.size - added
  minutesRemaining = remaining
  showProgress(added, remaining)
  get("introProgress").textContent = added ? `, but since then, you guys have filled in ${added}\u00a0more!` : "."
  get("introMissing").textContent = remaining === 1 ? "1 minute" : `${remaining} minutes`
  get("introInvitation").hidden = !remaining
  get("introComplete").hidden = !!remaining
  get("introDraw").hidden = !remaining
  return index
}

// Find which minutes have approved visitor drawings, then fetch just those hours.
async function loadApproved(refresh = false) {
  const index = visitorCount = await refreshProgress()
  const hours = new Set(Object.keys(index).filter(minute => index[minute] > 0).map(minute => Math.floor(minute/60)))
  const reads = [...hours].map(hour => loadHour(hour, refresh))
  if (pendingReviews.size) {
    const submittedHours = new Set([...pendingReviews.keys()].map(minute => Math.floor(minute / 60)))
    reads.push(galleryDrawings({galleryOnlyHours:[...submittedHours]}).then(({extras}) => settlePending(extras, true)))
  }
  await Promise.allSettled(reads)
}
// Mobile browsers may restore the entire old clock when returning from the gallery.
window.addEventListener("pageshow", event => {
  if (event.persisted && pendingReviews.size) loadApproved(true).catch(() => {})
})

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
  originalMinutes = new Set(Object.keys(collection))
  for(let minute=0;minute<720;minute++) {
    try {
      if(collection[minute]) continue
      const item=JSON.parse(localStorage.getItem(storageKey(minute)))
      if (item?.mine && item.strokes?.length) {
        collection[minute] = item
        if (mineLabel(item) === "pending review") pendingReviews.set(minute, JSON.stringify(item.strokes))
      }
    } catch { /* The archive works even with browser storage disabled. */ }
  }
  // Approved visitor drawings count from the start, for the opening pick, "random", and
  // fast-forward. Don't hold the page up for them for long.
  const loadingApproved = loadApproved().catch(() => {})
  await Promise.race([loadingApproved, new Promise(done => setTimeout(done, 1500))])
  // A link such as ?at=4:35 opens straight on that minute. Otherwise open on the real time
  // when someone drew it, or on a random drawing rather than an empty minute, and stay
  // there until the visitor moves.
  const now = localMinute()
  let at = linkedMinute()
  if (at !== null) {
    await loadHour(Math.floor(cycle(at) / 60)).catch(() => {})
    const id = new URLSearchParams(location.search).get("drawing")
    if (id && /^[a-z0-9]+-[a-z0-9]+$/.test(id)) {
      const find = minute => approved[Math.floor(minute/60)]?.[minute]?.find(item => drawingId(item) === id)
      let minute = cycle(at)
      let item = find(minute)
      // The drawing may have moved since the link was shared.
      if (!item) {
        await loadingApproved
        for (const key of Object.keys(visitorCount)) {
          item = find(Number(key))
          if (item) { minute = Number(key); break }
        }
      }
      if (!item && !drawing) {
        // A failed hour request isn't evidence that this drawing was removed.
        // Try the gallery's batch read before switching away from the clock.
        const {hours} = await galleryDrawings()
        for (const [key, choices] of Object.entries(hours)) {
          item = choices.find(entry => drawingId(entry) === id)
          if (item) { minute = Number(key); break }
        }
        if (!item) return location.replace("./gallery#" + id)
      }
      if (item) {
        linkedDrawing = {minute, item}
        at = at - cycle(at) + minute
      }
    }
    visit(at)
  } else if (hasDrawing(now)) visit(now)
  else if (!showRandomArrival()) {
    // On a slow connection keep the real minute drawable until visitors load.
    visit(now)
    const start = navigation
    loadingApproved.then(() => {
      if (navigation === start && !drawing && !hasDrawing(localMinute())) showRandomArrival()
    })
  }
  get("drawRandom").disabled = false
  for (const example of examples) example.disabled = false
  resend()
  if (location.hash === "#about") get("about").click()
  // A sketch resumed after a reload is already on screen; leaving it goes back to
  // whatever the clock would have opened on.
  if (drawing) { priorLive = live; return }
  if (location.hash === "#draw") await openDrawLink()
  else if (!info.open && at === null) showIntro()
}
// Session storage follows the tab, while history state belongs to one page.
// A fresh shared link must open its drawing even when the tab has a draft.
try {
  const kept = JSON.parse(sessionStorage.getItem(sketchKey))
  const draftMinute = history.state?.draftMinute
  const active = Number.isInteger(kept?.minute) && Array.isArray(kept.strokes)
  const legacyReload = draftMinute == null && linkedMinute() === null &&
    performance.getEntriesByType("navigation")[0]?.type === "reload"
  if (active && (draftMinute === kept.minute || legacyReload)) {
    beginDrawing(kept.minute, kept)
  } else {
    if (active) {
      setAside(kept.minute, kept.strokes, kept.name)
      forgetSketch()
    }
    if (Number.isInteger(draftMinute) && sketchAside(draftMinute)) beginDrawing(draftMinute)
  }
} catch { /* fine without storage */ }
function finishStartup() {
  get("loading").hidden = true
  clock.classList.remove("starting")
  if (drawing && !info.open) get("target").focus({preventScroll:true})
}

load().then(finishStartup, () => {
  get("loading").textContent = "The sketches couldn’t load. Reload to try again."
  get("loading").hidden = false
  clock.classList.remove("starting")
})

