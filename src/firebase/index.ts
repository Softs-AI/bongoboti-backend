import firebase from "firebase-admin";

// Service-account credentials come from the environment, never from a file in
// the repo. FIREBASE_SERVICE_ACCOUNT_BASE64 is the service-account JSON,
// base64-encoded:  base64 -w0 serviceAccountKey.json
// Without it push notifications are simply off; the rest of the API runs.
const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;

if (encoded && firebase.apps.length === 0) {
  try {
    const serviceAccount = JSON.parse(
      Buffer.from(encoded, "base64").toString("utf8")
    );
    firebase.initializeApp({
      credential: firebase.credential.cert(serviceAccount),
    });
  } catch (error: any) {
    console.error("Firebase init failed:", error.message);
  }
} else if (!encoded) {
  console.warn("FIREBASE_SERVICE_ACCOUNT_BASE64 not set: push notifications disabled");
}

export default firebase;
