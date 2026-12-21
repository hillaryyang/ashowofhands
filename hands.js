// Read the time off a sketch drawn on the pad (1000 × 1000 coordinates).
// It finds the face, then the straight lines that start at its middle, and reads them as
// hands. A clock has two hands and both start at the center, so anything else gets no
// reading. A reading is only a suggestion: the artist can always override it.
const ORIGIN = .18 // how far from the center a hand may start, as a share of the face's radius
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y)
const difference = (a,b) => Math.abs((a-b+540)%360-180)
const angleOf = (from,to) => (Math.atan2(to.x-from.x, from.y-to.y)*180/Math.PI + 360)%360
const box = points => {
  let l=Infinity, t=Infinity, r=-Infinity, b=-Infinity
  for (const p of points) { l=Math.min(l,p.x); r=Math.max(r,p.x); t=Math.min(t,p.y); b=Math.max(b,p.y) }
  return {mid:{x:(l+r)/2, y:(t+b)/2}, width:r-l, height:b-t}
}
// How much of the way around `center` these points reach, in degrees.
function sweep(points, center) {
  if (points.length < 2) return 0
  const angles = points.map(p => angleOf(center,p)).sort((a,b) => a-b)
  let gap = 360 - angles.at(-1) + angles[0]
  for (let i=1; i<angles.length; i++) gap = Math.max(gap, angles[i]-angles[i-1])
  return 360 - gap
}
// Thin a stroke to at most `count` evenly spaced points, keeping both ends.
const thin = (line, count=64) => line.length <= count ? line
  : Array.from({length:count}, (_,i) => line[Math.round(i*(line.length-1)/(count-1))])

function findFace(lines) {
  // A stroke that goes most of the way around its own middle is the face.
  for (const line of lines) {
    const {mid,width,height} = box(line)
    const radius = (width+height)/4
    if (Math.min(width,height) < 250) continue
    if (line.every(p => distance(p,mid) > radius*.55) && sweep(line,mid) >= 270) return {center:mid, radius, line, drawn:true}
  }
  // A face drawn in pieces still rings its middle.
  const all = lines.flat()
  if (all.length) {
    const {mid,width,height} = box(all)
    const radius = Math.max(width,height)/2
    if (radius >= 150 && sweep(all.filter(p => distance(p,mid) > radius*.7), mid) >= 270) return {center:mid, radius, drawn:true}
  }
  // No face yet.
  return {center:{x:500,y:500}, radius:400, drawn:false}
}

// The longest straight run of `arm`, which starts at the hub and heads outward.
function straightRun(arm) {
  const hub = arm[0]
  let best = null
  for (let i=1; i<arm.length; i++) {
    const tip = arm[i], length = distance(hub,tip)
    if (best && length <= best.length) continue
    const dx = tip.x-hub.x, dy = tip.y-hub.y
    const slack = .13*length + 8
    let straight = true
    for (let j=1; j<i && straight; j++) {
      const along = ((arm[j].x-hub.x)*dx + (arm[j].y-hub.y)*dy)/length
      const aside = Math.abs((arm[j].x-hub.x)*dy - (arm[j].y-hub.y)*dx)/length
      straight = aside <= slack && along >= -slack && along <= length+slack
    }
    if (straight) best = {length, tip, end:i}
  }
  if (!best) return null
  // Aim along the outer half of the run, which a hooked or arrowed tip barely moves.
  let x=0, y=0
  for (let j=1; j<=best.end; j++) {
    const d = distance(hub,arm[j])
    if (d >= best.length*.5) { x += (arm[j].x-hub.x)/d; y += (arm[j].y-hub.y)/d }
  }
  return {length:best.length, angle:angleOf({x:0,y:0},{x,y}), from:hub}
}

// How far a stroke strays to the side of its own long axis, as a share of its length.
// A line stays near 0 however often it is retraced; a numeral or a loop doesn't.
function spread(line) {
  const farthest = from => line.reduce((best,p) => distance(p,from) > distance(best,from) ? p : best, from)
  const a = farthest(line[0]), b = farthest(a), length = distance(a,b)
  if (!length) return 1
  return Math.max(...line.map(p => Math.abs((p.x-a.x)*(b.y-a.y) - (p.y-a.y)*(b.x-a.x))/length))/length
}

function findHands(lines, face, origin = ORIGIN) {
  const {center,radius} = face
  const arms = []
  let stray = false
  for (const raw of lines) {
    if (raw === face.line || raw.length < 2) continue
    const line = thin(raw)
    // A stroke may hold one hand or both. Try splitting it at each point at the center
    // and keep the split that leaves the most straight line.
    let best = null
    line.forEach((p,i) => {
      const off = distance(p,center)
      if (off > origin*radius) return
      const pair = [straightRun(line.slice(0,i+1).reverse()), straightRun(line.slice(i))].filter(Boolean)
      const total = pair.reduce((sum,arm) => sum+arm.length, 0) - off*.5
      if (!best || total > best.total) best = {total, pair}
    })
    if (best) { arms.push(...best.pair); continue }
    // A long straight line that reaches into the face without starting at its center
    // looks like a hand in the wrong place, even when it was gone over a few times. A
    // numeral or a squiggle spreads out to the side instead, and is left alone.
    const run = straightRun(line)
    const reach = Math.min(...line.map(p => distance(p,center)))
    if (run && run.length >= .25*radius && run.length >= .8*distance(line[0],line.at(-1)) && reach < .5*radius && spread(line) < .25) stray = true
  }
  // Going over a hand twice still makes one hand.
  const hands = []
  for (const arm of arms.sort((a,b) => b.length-a.length)) {
    if (arm.length < .2*radius || arm.length > 1.3*radius) continue
    const again = hands.some(hand => difference(hand.angle,arm.angle) < 12 && arm.length > hand.length*.75)
    if (!again) hands.push(arm)
  }
  return {hands, stray, radius}
}

// The hour is read the way a person reads it. People often leave the hour hand near its
// number instead of moving it along with the minutes, so a hand that lags behind where it
// belongs counts for less than one that has run ahead: a hand just past the 10 with the
// minute hand on 54 is 10:54, not 9:54.
const lag = .5
const read = (minuteHand, hourHand) => {
  const minutes = Math.round(minuteHand.angle/6)%60
  const lead = minutes*.5
  let best
  for (let hours = 0; hours < 12; hours++) {
    // Degrees past the hour's number, from -180 to 180.
    const past = ((hourHand.angle-hours*30+180)%360+360)%360-180
    const slip = past > lead ? past-lead : past >= 0 ? (lead-past)*lag : lead*lag-past
    if (!best || slip < best.slip) best = {hours, slip}
  }
  return {minute:best.hours*60+minutes, slip:best.slip}
}

// Returns {minute, matches} when the sketch can be read, or {unread: "face" | "hands"} when
// it has no face around it or doesn't have two clear hands. A reading also says how many
// degrees each hand is from where the target time puts it (minuteOff, hourOff).
export function readHands(strokes, target) {
  const lines = strokes.map(([xs,ys]) => xs.map((x,i) => ({x, y:ys[i]})))
  const face = findFace(lines)
  if (!face.drawn) return {unread:"face"}
  const {hands, stray, radius} = findHands(lines, face)
  // No reading unless there are one or two lines from the center and nothing else
  // pretending to be a hand.
  if (!hands.length || hands.length > 2 || stray) return {unread:"hands"}
  if (hands[1] && distance(hands[0].from, hands[1].from) > .2*radius) return {unread:"hands"}
  const [long, short=long] = hands
  const fits = (minuteHand, hourHand) =>
    // a minute either side still counts (each minute is 6°, so 9° reads as at most one off)
    difference(minuteHand.angle, target%60*6) < 9 && difference(hourHand.angle, target%720*.5) <= 20
  const off = (minuteHand, hourHand) => ({
    minuteOff: difference(minuteHand.angle, target%60*6),
    hourOff: difference(hourHand.angle, target%720*.5)
  })
  const alike = short.length > long.length*.8
  const usual = read(long, short), swapped = read(short, long)
  // A sketch that fits the time asked for is read in that hour, and its minute hand says
  // which minute: the one just before, on, or just after.
  const near = reading => {
    const base = target - target%60 + reading.minute%60
    const minute = [base-60, base, base+60].reduce((a,b) => Math.abs(b-target) < Math.abs(a-target) ? b : a)
    return (minute%720+720)%720
  }
  // A single line only counts when the time asked for has both hands on top of each
  // other, as at 12:00 or 6:33.
  if (hands.length < 2) return fits(long, long) ? {minute:near(usual), matches:true, ...off(long, long)} : {unread:"hands"}
  if (fits(long, short)) return {minute:near(usual), matches:true, ...off(long, short)}
  // Hands of nearly the same length can be read either way round.
  if (alike && fits(short, long)) return {minute:near(swapped), matches:true, ...off(short, long)}
  // Right angles, wrong lengths: the artist gave the hour the long hand.
  if (hands.length > 1 && fits(short, long)) return {minute:usual.minute, matches:false, swapped:true, ...off(short, long)}
  // Otherwise prefer whichever way round makes a real time.
  const reading = alike && swapped.slip + 5 < usual.slip ? swapped : usual
  return {minute:reading.minute, matches:false, ...(reading === swapped ? off(short, long) : off(long, short))}
}

// Place the review guide at the hand joint when it is clear. A drawing
// without readable hands can still be compared using the face alone.
export function reviewDial(strokes) {
  const lines = strokes.map(([xs,ys]) => xs.map((x,i) => ({x, y:ys[i]})))
  const face = findFace(lines)
  if (!face.drawn) return null
  const {hands} = findHands(lines, face, .45)
  if (hands.length === 2 && distance(hands[0].from, hands[1].from) < .2*face.radius) {
    return {center:box(hands.map(hand => hand.from)).mid, radius:face.radius}
  }
  return {center:face.center, radius:face.radius}
}

// A forgiving second opinion for the review page, never used on the site itself. It lets
// hands start further from the middle, ignores numbers, arrowheads and other extra marks,
// and picks whichever two lines come closest to the time asked for. Returns
// {matches, minuteOff, hourOff} or {unread}.
export function readLoosely(strokes, target) {
  const lines = strokes.map(([xs,ys]) => xs.map((x,i) => ({x, y:ys[i]})))
  const face = findFace(lines)
  if (!face.drawn) return {unread:"face"}
  const hands = findHands(lines, face, .45).hands.slice(0, 4)
  if (!hands.length) return {unread:"hands"}
  let best = null
  for (const minuteHand of hands) for (const hourHand of hands) {
    if (minuteHand === hourHand && hands.length > 1) continue
    const minuteOff = difference(minuteHand.angle, target%60*6), hourOff = difference(hourHand.angle, target%720*.5)
    if (!best || minuteOff + hourOff < best.minuteOff + best.hourOff) best = {minuteOff, hourOff}
  }
  // Two minutes either side counts here, so borderline ones get looked at.
  return {...best, matches: best.minuteOff < 15 && best.hourOff <= 25}
}
