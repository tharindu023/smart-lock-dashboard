import React, { useEffect, useState } from "react";
import Web3 from "web3";
import { contractABI, contractAddress } from "./contractABI";
import mqtt from "mqtt";
import { motion } from "framer-motion";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { Lock, Unlock, Clock } from "lucide-react";

// 🧩 Firebase Imports
import { db } from "./firebase"; // Make sure firebase.js exists and exports db
import { getAuth, signInAnonymously } from "firebase/auth";
import {
  collection,
  addDoc,
  query,
  orderBy,
  onSnapshot,
} from "firebase/firestore";

const doors = [
  { id: 1, name: "Front Door" },
  { id: 2, name: "Office Door" },
  { id: 3, name: "Garage Door" },
];

// ====== MQTT Broker ======
const MQTT_BROKER = "wss://broker.emqx.io:8084/mqtt";
// --- SECURITY UPDATE: Read credentials from Environment Variables ---
// These MUST be set in your Vercel project settings
const MQTT_USER = process.env.REACT_APP_MQTT_USER;
const MQTT_PASS = process.env.REACT_APP_MQTT_PASS;
// ------------------------------------------------------------------


function App() {
  const [account, setAccount] = useState("");
  const [contract, setContract] = useState(null);
  const [status, setStatus] = useState({});
  const [owners, setOwners] = useState({});
  const [trustedAccess, setTrustedAccess] = useState({});
  const [trustedUser, setTrustedUser] = useState("");
  const [removeUser, setRemoveUser] = useState("");
  const [mqttClient, setMqttClient] = useState(null);
  const [mqttConnected, setMqttConnected] = useState(false);
  const [activityLog, setActivityLog] = useState([]);

  // ====== Check for MQTT Credentials ======
  useEffect(() => {
    if (!MQTT_USER || !MQTT_PASS) {
      console.error("CRITICAL: MQTT Credentials not found in environment variables!");
      toast.error("❌ MQTT Configuration Error! Check environment variables.");
    }
  }, []);


  // ====== Init Web3 ======
  useEffect(() => {
    const init = async () => {
      if (window.ethereum) {
        try {
          await window.ethereum.request({ method: "eth_requestAccounts" });
          const web3 = new Web3(window.ethereum);
          const accounts = await web3.eth.getAccounts();
          setAccount(accounts[0]);

          // Make sure contractAddress and contractABI are imported correctly
          if (!contractAddress || !contractABI) {
             toast.error("❌ Contract details not found! Check contractABI.js");
             console.error("contractAddress or contractABI is missing/undefined.");
             return; // Stop initialization if contract details are missing
          }

          const instance = new web3.eth.Contract(contractABI, contractAddress);
          setContract(instance);

          const doorOwners = {};
          const doorStatus = {};
          const trusted = {};

          for (const door of doors) {
            // Check if contract methods exist before calling
             if (instance.methods.doors && instance.methods.isTrusted) {
               const doorData = await instance.methods.doors(door.id).call();
               doorOwners[door.id] = doorData.owner?.toLowerCase();
               doorStatus[door.id] = doorData.locked;
               const isTrusted = await instance.methods
                 .isTrusted(door.id, accounts[0])
                 .call();
               trusted[door.id] = isTrusted;
            } else {
               console.error(`Contract methods 'doors' or 'isTrusted' not found for door ${door.id}. Check ABI.`);
               toast.error(`❌ ABI Error for Door ${door.id}`);
            }
          }

          setOwners(doorOwners);
          setStatus(doorStatus);
          setTrustedAccess(trusted);
        } catch (err) {
          console.error("Web3 Init Error:", err); // Log the full error
          toast.error("❌ MetaMask/Contract Error: " + err.message);
        }
      } else {
        toast.error("❌ MetaMask not detected!");
      }
    };
    init();
  }, []); // Ensure contractABI/contractAddress aren't needed here if static

  // ====== Firestore Listener ======
  useEffect(() => {
    if (!db) {
       console.error("Firestore DB instance is not available. Check firebase.js");
       toast.error("❌ Firestore connection error!");
       return; // Don't proceed if db is not initialized
    }
    const q = query(collection(db, "activityLogs"), orderBy("timestamp", "desc"));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setActivityLog(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
    }, (error) => { // Add error handling for the listener
       console.error("Firestore Snapshot Error:", error);
       toast.error("❌ Error fetching activity logs.");
    });
    return unsubscribe; // Cleanup listener on unmount
  }, []); // Ensure db doesn't need to be in dependency array if stable


  // ====== Firebase Anonymous Auth ======
  useEffect(() => {
     // Check if db is initialized before getting auth
     if (!db) return;
    const auth = getAuth(); // Assumes getAuth uses the initialized app from firebase.js
    signInAnonymously(auth)
      .then(() => {
        console.log("Firebase anonymous auth successful.");
      })
      .catch((error) => {
        console.error("Firebase Auth Error:", error);
        toast.error("❌ Could not connect to logging service.");
      });
  }, []); // db might be needed if firebase init is async

  // ====== Add Log to Firestore ======
  const addLog = async (doorId, action, user) => {
    if (!db) {
      console.error("Firestore DB instance is not available for logging.");
      return;
    }
    const doorName = doors.find((d) => d.id === doorId)?.name || "Unknown Door";
    try {
      await addDoc(collection(db, "activityLogs"), {
        doorId,
        doorName,
        action,
        user: user ? user.substring(0, 10) + '...' : 'N/A', // Shorten user address for display
        fullUser: user, // Keep full address if needed elsewhere
        timestamp: new Date(),
      });
    } catch (err) {
      console.error("Firestore Log Error:", err);
    }
  };

  // ====== MQTT ======
  useEffect(() => {
    // Only connect if credentials exist
    if (!MQTT_USER || !MQTT_PASS) {
      console.warn("MQTT connection skipped: Credentials missing.");
      return;
    }
     // And if contract is ready (optional, but prevents early connect attempts)
     if (!contract) {
        console.warn("MQTT connection skipped: Contract not ready.");
        return;
     }


    const clientId = "webapp_" + Math.random().toString(16).substr(2, 8);
    console.log(`Attempting MQTT connection to ${MQTT_BROKER} as ${clientId}`);
    const client = mqtt.connect(MQTT_BROKER, {
      clientId,
      username: MQTT_USER,
      password: MQTT_PASS,
      clean: true,
      reconnectPeriod: 2000, // Reconnect every 2 seconds if disconnected
      connectTimeout: 4000, // Connection attempt timeout
    });

    setMqttClient(client);

    client.on("connect", () => {
      setMqttConnected(true);
      toast.success("✅ MQTT Connected");
      console.log("MQTT Connected Successfully.");

      // Subscribe to topics
      client.subscribe("door/+/status", (err) => {
        if (!err) {
          console.log("Subscribed to door/+/status");
        } else {
          console.error("MQTT Status Subscription Error:", err);
           toast.error("❌ MQTT Status Sub Error");
        }
      });
      client.subscribe("door/+/hello", (err) => {
         if (!err) {
            console.log("Subscribed to door/+/hello");
         } else {
            console.error("MQTT Hello Subscription Error:", err);
            toast.error("❌ MQTT Hello Sub Error");
         }
      });
    });

    client.on("message", (topic, message) => {
      const payload = message.toString();
      console.log(`MQTT Message Received - Topic: ${topic}, Payload: ${payload}`);
      const topicParts = topic.split('/');

      // Check for a status message: "door/1/status" -> "LOCK" or "UNLOCK"
      if (topicParts.length === 3 && topicParts[0] === 'door' && topicParts[2] === 'status') {
        const id = parseInt(topicParts[1], 10);
         if (isNaN(id)) {
            console.warn("Received status for invalid door ID:", topicParts[1]);
            return;
         }
        const isLocked = (payload === "LOCK");

        setStatus((prev) => ({ ...prev, [id]: isLocked }));

        // Log confirmation from hardware
        addLog(id, isLocked ? "🔒 Locked" : "🔓 Unlocked", "ESP32");
      }

      // Check for a hello message: "door/1/hello" -> "ESP32_ONLINE"
      if (topicParts.length === 3 && topicParts[0] === 'door' && topicParts[2] === 'hello') {
        const id = parseInt(topicParts[1], 10);
         if (isNaN(id)) {
            console.warn("Received hello for invalid door ID:", topicParts[1]);
            return;
         }
        if (payload === "ESP32_ONLINE") {
          toast.info(`🔄 ESP32 for Door ${id} Reconnected, syncing...`);
          console.log(`ESP32 for Door ${id} reported online.`);
        }
      }
    });

    client.on("error", (err) => {
      console.error("MQTT Connection Error:", err);
      toast.error(`❌ MQTT Connection Failed: ${err.message}`);
      setMqttConnected(false); // Update connection status on error
    });

     client.on("reconnect", () => {
       console.log("MQTT attempting to reconnect...");
       setMqttConnected(false); // Show as offline during reconnect attempt
     });

     client.on("close", () => {
       console.log("MQTT connection closed.");
       setMqttConnected(false); // Ensure status reflects disconnection
     });

     client.on("offline", () => {
        console.log("MQTT client is offline.");
        setMqttConnected(false); // Ensure status reflects offline state
     });


    // Cleanup function: Disconnect MQTT client when component unmounts
    return () => {
      if (client) {
         console.log("Disconnecting MQTT client...");
        client.end(true); // Force close, don't wait for queued messages
         setMqttClient(null);
         setMqttConnected(false);
      }
    };
   // Re-run useEffect if contract changes (e.g., after init) or if credentials change (less likely)
  }, [contract]); // Added contract to dependency array


  // ====== Toggle Door ======
  const toggleDoor = async (doorId) => {
    // Add checks for account and contract methods
    if (!account) return toast.warn("Wallet not connected yet.");
    if (!contract || !contract.methods.toggleDoor || !contract.methods.getStatus) {
       console.error("Contract or required methods not available for toggleDoor.");
       return toast.error("❌ Contract interaction error.");
    }
    if (!mqttClient || !mqttConnected) return toast.warn("MQTT not connected.");


    console.log(`Attempting to toggle door ${doorId} by ${account}`);
    try {
      // 1. Send Blockchain transaction
       console.log(`Sending toggleDoor(${doorId}) transaction...`);
      await contract.methods.toggleDoor(doorId).send({ from: account });
       console.log(`toggleDoor(${doorId}) transaction successful.`);

      // 2. Get new status from contract (Confirmation after tx)
       console.log(`Fetching updated status for door ${doorId}...`);
      const updatedStatus = await contract.methods.getStatus(doorId).call();
       console.log(`New status for door ${doorId} from contract: ${updatedStatus ? 'Locked' : 'Unlocked'}`);
      setStatus((prev) => ({ ...prev, [doorId]: updatedStatus }));

      // 3. Publish to the correct, specific MQTT topic
      const topic = `door/${doorId}/control`;
      const command = updatedStatus ? "LOCK" : "UNLOCK";
       console.log(`Publishing MQTT command "${command}" to topic "${topic}"`);
      mqttClient.publish(topic, command, (err) => {
         if (err) {
            console.error("MQTT Publish Error:", err);
            toast.error("❌ Failed to send command via MQTT.");
         } else {
             console.log(`MQTT command "${command}" published successfully.`);
         }
      });


      // 4. Show success toast (Log entry is handled by MQTT confirmation)
      const action = updatedStatus ? "🔒 Locked" : "🔓 Unlocked";
      toast.success(`Door ${doorId} command sent: ${action}`);

    } catch (err) {
       console.error("Toggle Door Error:", err);
       // Check for common MetaMask errors
       if (err.code === 4001) { // User rejected transaction
         toast.error("❌ Transaction rejected.");
       } else if (err.message.includes("gas required exceeds allowance")) {
          toast.error("❌ Transaction Failed: Not enough gas.");
       } else {
          toast.error("❌ Transaction failed: " + err.message);
       }
    }
  };

  // ====== Add/Remove Trusted ======
  const addTrustedUserHandler = async (doorId, userAddress) => { // Accept address as argument
     if (!account) return toast.warn("Wallet not connected yet.");
     if (!contract || !contract.methods.addTrustedUser) {
        console.error("Contract or addTrustedUser method not available.");
        return toast.error("❌ Contract interaction error.");
     }
    if (!userAddress || !Web3.utils.isAddress(userAddress)) { // Validate address format
       return toast.warn("Enter a valid Ethereum address.");
    }

    console.log(`Attempting to add trusted user ${userAddress} for door ${doorId} by ${account}`);
    try {
      await contract.methods.addTrustedUser(doorId, userAddress).send({ from: account });
      toast.success(`✅ ${userAddress.substring(0,6)}... added as trusted`);
      console.log(`Successfully added trusted user ${userAddress} for door ${doorId}`);
      // Log the administrative action
      addLog(doorId, `➕ Added trusted: ${userAddress.substring(0,6)}...`, account);
      // Clear the input specific to this door (logic needs adjustment, see note below)
      // setTrustedUserInput(prev => ({ ...prev, [doorId]: "" })); // Requires state change as suggested before
       setTrustedUser(""); // Keep simple for now, affects all inputs
    } catch (err) {
       console.error("Add Trusted User Error:", err);
        if (err.code === 4001) {
          toast.error("❌ Add user transaction rejected.");
        } else {
           toast.error("❌ Failed to add user: " + err.message);
        }
    }
  };

  const removeTrustedUserHandler = async (doorId, userAddress) => { // Accept address as argument
     if (!account) return toast.warn("Wallet not connected yet.");
      if (!contract || !contract.methods.removeTrustedUser) {
        console.error("Contract or removeTrustedUser method not available.");
        return toast.error("❌ Contract interaction error.");
     }
     if (!userAddress || !Web3.utils.isAddress(userAddress)) { // Validate address format
       return toast.warn("Enter a valid Ethereum address to remove.");
     }


    console.log(`Attempting to remove trusted user ${userAddress} for door ${doorId} by ${account}`);
    try {
      await contract.methods.removeTrustedUser(doorId, userAddress).send({ from: account });
      toast.success(`✅ ${userAddress.substring(0,6)}... removed`);
      console.log(`Successfully removed trusted user ${userAddress} for door ${doorId}`);
      // Log the administrative action
      addLog(doorId, `❌ Removed trusted: ${userAddress.substring(0,6)}...`, account);
       // Clear the input specific to this door (logic needs adjustment)
       // setRemoveUserInput(prev => ({ ...prev, [doorId]: "" })); // Requires state change
       setRemoveUser(""); // Keep simple for now
    } catch (err) {
       console.error("Remove Trusted User Error:", err);
       if (err.code === 4001) {
         toast.error("❌ Remove user transaction rejected.");
       } else {
         toast.error("❌ Failed to remove user: " + err.message);
       }
    }
  };

  // ====== UI ======
  return (
    <div className="relative min-h-screen font-sans bg-gradient-to-br from-gray-900 via-black to-gray-800 text-white">
      <ToastContainer position="bottom-right" autoClose={3000} theme="dark" />

      {/* Header */}
      <header className="flex justify-between items-center px-8 py-6 bg-white/5 backdrop-blur-lg border-b border-white/10 shadow-lg sticky top-0 z-20">
        <h1 className="text-3xl font-bold tracking-wide text-cyan-400">
          🔐 Smart Lock Dashboard
        </h1>
        <div className="text-right">
          <p className="text-gray-300">
            Wallet:{" "}
            <span className="text-green-300 font-mono text-xs md:text-sm break-all">
              {account || "Not Connected"}
            </span>
          </p>
          <p>
            MQTT:{" "}
            <span className={mqttConnected ? "text-green-400" : "text-red-400"}>
              {mqttConnected ? "🟢 Online" : "🔴 Offline"}
            </span>
          </p>
        </div>
      </header>

      {/* Doors + Activity Log */}
      <main className="grid grid-cols-1 md:grid-cols-3 gap-6 p-8">
        {doors.map((door) => (
          <motion.div
            key={door.id}
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: door.id * 0.2 }}
            className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 text-center shadow-xl border border-white/10 hover:shadow-cyan-500/40 hover:scale-105 transition flex flex-col justify-between" // Added flex for layout
          >
             {/* Top Section: Name and Status */}
             <div>
               <h2 className="text-xl font-semibold mb-3">{door.name}</h2>
               <p className="mb-5 text-lg min-h-[1.5em]"> {/* Added min-height for consistent spacing */}
                 {status[door.id] === undefined
                   ? <span className="text-gray-400">⏳ Loading...</span>
                   : status[door.id]
                   ? <span className="text-red-400">🔒 Locked</span>
                   : <span className="text-green-400">🔓 Unlocked</span>}
               </p>
             </div>


             {/* Middle Section: Action Button or Auth Message */}
            <div className="my-4"> {/* Added margin for spacing */}
               {(account && (account.toLowerCase() === owners[door.id] || trustedAccess[door.id])) ? ( // Check if account exists
                 <button
                   onClick={() => toggleDoor(door.id)}
                   disabled={!mqttConnected || !contract} // Disable if MQTT/Contract not ready
                   className={`w-full py-3 text-lg font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition transform hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed ${
                     status[door.id]
                       ? "bg-green-600 hover:bg-green-500 shadow-green-400/50"
                       : "bg-red-600 hover:bg-red-500 shadow-red-400/50"
                   }`}
                 >
                   {status[door.id] ? <Unlock size={20} /> : <Lock size={20} />}
                   {status[door.id] ? "UNLOCK" : "LOCK"}
                 </button>
               ) : account ? ( // Only show "Not authorized" if connected but not owner/trusted
                 <p className="text-red-400">❌ Not authorized</p>
               ) : (
                  <p className="text-yellow-400">⚠️ Connect Wallet</p> // Prompt to connect if account is missing
               )}
            </div>


            {/* Bottom Section: Owner Controls */}
            {account && account.toLowerCase() === owners[door.id] && ( // Check if account exists
              <div className="mt-6 text-left border-t border-white/10 pt-4"> {/* Added top border */}
                <h4 className="mb-3 font-semibold text-cyan-300">Manage Trusted Users</h4>
                <div className="flex mb-3">
                  <input
                    type="text"
                    placeholder="Add address 0x..."
                    value={trustedUser} // Still uses shared state - needs update for per-door input
                    onChange={(e) => setTrustedUser(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-l-lg bg-gray-800 text-white border border-gray-600 focus:outline-none focus:ring-2 focus:ring-cyan-500 text-sm" // Added focus style and smaller text
                  />
                  <button
                     onClick={() => addTrustedUserHandler(door.id, trustedUser)} // Pass address
                     disabled={!contract} // Disable if contract not ready
                    className="px-4 bg-blue-600 rounded-r-lg hover:bg-blue-500 transition disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
                <div className="flex">
                  <input
                    type="text"
                    placeholder="Remove address 0x..."
                    value={removeUser} // Still uses shared state
                    onChange={(e) => setRemoveUser(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-l-lg bg-gray-800 text-white border border-gray-600 focus:outline-none focus:ring-2 focus:ring-cyan-500 text-sm" // Added focus style and smaller text
                  />
                  <button
                     onClick={() => removeTrustedUserHandler(door.id, removeUser)} // Pass address
                     disabled={!contract} // Disable if contract not ready
                    className="px-4 bg-red-600 rounded-r-lg hover:bg-red-500 transition disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        ))}

        {/* 🧾 Activity Log */}
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
          className="col-span-1 md:col-span-3 bg-white/10 backdrop-blur-lg rounded-2xl p-6 shadow-xl border border-white/10"
        >
          <h2 className="text-2xl font-bold mb-4 flex items-center gap-2 text-cyan-300">
            <Clock size={22} /> Activity Log
          </h2>
          <div className="overflow-y-auto max-h-64 text-sm text-gray-200">
            {activityLog.length === 0 ? (
              <p className="text-gray-500 italic">No recent activity...</p>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-700 text-cyan-400">
                    <th className="py-2 px-2">Time</th> {/* Increased padding */}
                    <th className="py-2 px-2">Door</th>
                    <th className="py-2 px-2">Action</th>
                    <th className="py-2 px-2">User</th>
                  </tr>
                </thead>
                <tbody>
                  {activityLog.map((log) => (
                    <tr key={log.id} className="border-b border-gray-800 hover:bg-white/5 transition"> {/* Added hover effect */}
                      <td className="py-2 px-2 whitespace-nowrap"> {/* Prevent wrapping */}
                        {/* Changed toLocaleTimeString to toLocaleString */}
                        {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : 'Invalid Date'} {/* Safer date handling */}
                      </td>
                      <td className="py-2 px-2">{log.doorName}</td>
                      <td className="py-2 px-2">{log.action}</td>
                      <td className="py-2 px-2 text-gray-400 font-mono text-xs break-all"> {/* Smaller mono font, break long addresses */}
                         {log.user} {/* Display shortened user from addLog */}
                       </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </motion.div>
      </main>

       {/* Footer */}
       <footer className="text-center p-4 text-gray-500 text-xs border-t border-white/10 mt-8">
          Smart Lock Dashboard - Integrating Blockchain & IoT
       </footer>
    </div>
  );
}

export default App;

