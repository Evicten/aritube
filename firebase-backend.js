/* Connects AriTube to Firebase (Google sign-in + Firestore). Does nothing until
   firebase-config.js sets window.ARITUBE_FIREBASE. See README → "Accounts and sync". */
const cfg = window.ARITUBE_FIREBASE;
if (cfg && cfg.apiKey && window.AriCloudInit) {
  const V = '13.5.0';
  const [{ initializeApp }, Auth, FS] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
  ]);
  const app = initializeApp(cfg);
  const auth = Auth.getAuth(app);
  const db = FS.initializeFirestore(app, { ignoreUndefinedProperties: true });
  const { doc, getDoc, setDoc, updateDoc, deleteField, FieldPath, arrayUnion, arrayRemove, serverTimestamp } = FS;

  // turn SyncCore-style ops into updateDoc(field, value, field, value, …) arguments
  const toArgs = ops => ops.flatMap(op => [
    new FieldPath(...op.path),
    op.del ? deleteField() : op.union ? arrayUnion(...op.union) : op.remove ? arrayRemove(...op.remove) : op.value,
  ]);
  const userRef = uid => doc(db, 'users', uid);
  const sharedRef = doc(db, 'shared', 'catalog');

  window.AriCloudInit({
    onAuth: cb => Auth.onAuthStateChanged(auth, u => cb(u && { uid: u.uid, name: u.displayName || u.email, email: u.email, photo: u.photoURL })),
    signIn: () => Auth.signInWithPopup(auth, new Auth.GoogleAuthProvider()),
    signOut: () => Auth.signOut(auth),
    async getUserState(uid) { const s = await getDoc(userRef(uid)); return s.exists() ? s.data().state || null : null; },
    setUserState: (uid, state) => setDoc(userRef(uid), { state, updated: serverTimestamp() }),
    updateUserState: (uid, ops) => updateDoc(userRef(uid), ...toArgs(ops.map(o => ({ ...o, path: ['state', ...o.path] }))), 'updated', serverTimestamp()),
    // The rules only let editors read this document, so a successful read means "editor".
    async isEditor() { try { return (await getDoc(doc(db, 'config', 'editors'))).exists(); } catch (e) { return false; } },
    async getShared() { const s = await getDoc(sharedRef); return s.exists() ? s.data() : {}; },
    async updateShared(ops) {
      try { await updateDoc(sharedRef, ...toArgs(ops)); }
      catch (e) {
        if (e.code !== 'not-found') throw e;
        await setDoc(sharedRef, { videos: {}, courses: {} });
        await updateDoc(sharedRef, ...toArgs(ops));
      }
    },
  });
}
