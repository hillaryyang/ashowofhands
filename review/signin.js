// Reviewing away from your Mac: sign in with Google, and the page talks to Firestore
// as you. The database rules let one account, yours, read the queue and publish.
// The key only identifies the project (it's the one the clock itself ships with).
import {initializeApp} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"
import {getAuth, GoogleAuthProvider, signInWithPopup, signOut, connectAuthEmulator}
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"
import {reviewStore, project} from "./data.js"

const auth = getAuth(initializeApp({
  apiKey: "AIzaSyCKb3lnQub9WZ_RGgrw4RNYX9PcDzscSdE",
  authDomain: project + ".firebaseapp.com",
  projectId: project,
}))

// For trying changes against the Firebase emulators: localhost:8732/review/?signin=emulator
const practice = new URLSearchParams(location.search).get("signin") === "emulator"
if (practice) connectAuthEmulator(auth, "http://localhost:9099", {disableWarnings: true})

let minutes
export const request = reviewStore({
  token: () => auth.currentUser.getIdToken(),
  originals: () => minutes ??= fetch("../minutes.json").then(r => r.json()).then(all => Object.keys(all).map(Number)),
  host: practice ? "http://localhost:8080" : undefined,
})

// Who is signed in on this device, once the saved sign-in has loaded. null if nobody.
export async function account() {
  await auth.authStateReady()
  return auth.currentUser
}
export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider())
export const leave = () => signOut(auth)
