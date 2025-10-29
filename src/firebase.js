// src/firebase.js
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyCaMi-dLQC3kJ9UMhn2Ty_n3XnYHNsraq8",
  authDomain: "universalkey-92afa.firebaseapp.com",
  projectId: "universalkey-92afa",
  storageBucket: "universalkey-92afa.firebasestorage.app",
  messagingSenderId: "1082099533163",
  appId: "1:1082099533163:web:fb4c7d8110c422d866382e",
  measurementId: "G-T7D0XTJEM2",
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
