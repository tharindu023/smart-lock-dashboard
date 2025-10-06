import React, { useEffect, useState } from "react";
import Web3 from "web3";
import { contractABI, contractAddress } from "./contractABI";
import mqtt from "mqtt";
import { motion } from "framer-motion";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { Lock, Unlock } from "lucide-react";

const doors = [
  { id: 1, name: "Front Door" },
  { id: 2, name: "Office Door" },
  { id: 3, name: "Garage Door" }
];

// MQTT broker (secured WSS port)
const MQTT_BROKER = "wss://broker.emqx.io:8084/mqtt";
const MQTT_TOPIC_CONTROL = "door/lock/control";
const MQTT_TOPIC_STATUS = "door/lock/status";
const MQTT_TOPIC_HELLO = "door/lock/hello";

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

  // ====== Init Web3 ======
  useEffect(() => {
    const init = async () => {
      if (window.ethereum) {
        try {
          await window.ethereum.request({ method: "eth_requestAccounts" });
          const web3 = new Web3(window.ethereum);
          const accounts = await web3.eth.getAccounts();
          setAccount(accounts[0]);

          const instance = new web3.eth.Contract(contractABI, contractAddress);
          setContract(instance);

          const doorOwners = {};
          const doorStatus = {};
          const trusted = {};

          for (const door of doors) {
            const doorData = await instance.methods.doors(door.id).call();
            doorOwners[door.id] = doorData.owner.toLowerCase();
            doorStatus[door.id] = doorData.locked;
            const isTrusted = await instance.methods.isTrusted(door.id, accounts[0]).call();
            trusted[door.id] = isTrusted;
          }

          setOwners(doorOwners);
          setStatus(doorStatus);
          setTrustedAccess(trusted);
        } catch (err) {
          toast.error("❌ MetaMask Error: " + err.message);
        }
      } else {
        toast.error("❌ MetaMask not detected!");
      }
    };

    init();
  }, []);

  // ====== Force ESP32 sync ======
  const syncWithBlockchain = async (client) => {
    if (contract && client) {
      for (const door of doors) {
        try {
          const doorStatus = await contract.methods.getStatus(door.id).call();
          const command = doorStatus ? `LOCK${door.id}` : `UNLOCK${door.id}`;
          client.publish(MQTT_TOPIC_CONTROL, command);
          console.log("📡 Sync → Sent:", command);
        } catch (err) {
          console.error("❌ Failed to sync:", err);
        }
      }
    }
  };

  // ====== MQTT ======
  useEffect(() => {
    const clientId = "webapp_" + Math.random().toString(16).substr(2, 8);

    // secure MQTT connection with optional username/password
    const client = mqtt.connect(MQTT_BROKER, {
      clientId,
      username: "supun", // <-- set username in broker
      password: "12345", // <-- set password in broker
      clean: true,
      reconnectPeriod: 2000
    });

    setMqttClient(client);

    client.on("connect", () => {
      setMqttConnected(true);
      toast.success("✅ MQTT Connected");
      client.subscribe(MQTT_TOPIC_STATUS);
      client.subscribe(MQTT_TOPIC_HELLO);
      syncWithBlockchain(client);
    });

    client.on("message", (topic, message) => {
      const payload = message.toString();

      if (topic === MQTT_TOPIC_STATUS && /^(LOCK|UNLOCK)\d+/.test(payload)) {
        const isLocked = payload.startsWith("LOCK");
        const id = parseInt(payload.replace(/\D/g, ""), 10);
        setStatus((prev) => ({ ...prev, [id]: isLocked }));
      }

      if (topic === MQTT_TOPIC_HELLO && payload === "ESP32_ONLINE") {
        toast.info("🔄 ESP32 Reconnected, syncing...");
        syncWithBlockchain(client);
      }
    });

    client.on("error", (err) => {
      console.error("MQTT Error:", err);
      toast.error("❌ MQTT Connection Failed");
    });

    return () => client.end(true);
  }, [contract]);

  // ====== Toggle Door ======
  const toggleDoor = async (doorId) => {
    if (!contract) return;
    try {
      await contract.methods.toggleDoor(doorId).send({ from: account });
      const updatedStatus = await contract.methods.getStatus(doorId).call();
      setStatus((prev) => ({ ...prev, [doorId]: updatedStatus }));

      const command = updatedStatus ? `LOCK${doorId}` : `UNLOCK${doorId}`;
      mqttClient.publish(MQTT_TOPIC_CONTROL, command);

      toast.success(`Door ${doorId} ${updatedStatus ? "locked 🔒" : "unlocked 🔓"}`);
    } catch (err) {
      toast.error("❌ Transaction failed: " + err.message);
    }
  };

  // ====== Add/Remove Trusted ======
  const addTrustedUser = async (doorId) => {
    if (!trustedUser) return toast.warn("Enter a valid address.");
    await contract.methods.addTrustedUser(doorId, trustedUser).send({ from: account });
    toast.success(`✅ ${trustedUser} added as trusted`);
    setTrustedUser("");
  };

  const removeTrustedUserHandler = async (doorId) => {
    if (!removeUser) return toast.warn("Enter an address to remove.");
    await contract.methods.removeTrustedUser(doorId, removeUser).send({ from: account });
    toast.success(`✅ ${removeUser} removed`);
    setRemoveUser("");
  };

  // ====== UI ======
  return (
    <div className="relative min-h-screen font-sans bg-gradient-to-br from-gray-900 via-black to-gray-800 text-white">
      {/* Header */}
      <header className="flex justify-between items-center px-8 py-6 bg-white/5 backdrop-blur-lg border-b border-white/10 shadow-lg sticky top-0 z-20">
        <h1 className="text-3xl font-bold tracking-wide text-cyan-400">🔐 Smart Lock Dashboard</h1>
        <div className="text-right">
          <p className="text-gray-300">
            Wallet: <span className="text-green-300 font-mono">{account || "Not Connected"}</span>
          </p>
          <p>
            MQTT:{" "}
            <span className={mqttConnected ? "text-green-400" : "text-red-400"}>
              {mqttConnected ? "🟢 Online" : "🔴 Offline"}
            </span>
          </p>
        </div>
      </header>

      {/* Doors */}
      <main className="grid grid-cols-1 md:grid-cols-3 gap-6 p-8">
        {doors.map((door) => (
          <motion.div
            key={door.id}
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: door.id * 0.2 }}
            className="bg-white/10 backdrop-blur-lg rounded-2xl p-6 text-center shadow-xl border border-white/10 hover:shadow-cyan-500/40 hover:scale-105 transition"
          >
            <h2 className="text-xl font-semibold mb-3">{door.name}</h2>
            <p className="mb-5 text-lg">
              {status[door.id] === undefined
                ? "⏳ Loading..."
                : status[door.id]
                ? "🔒 Locked"
                : "🔓 Unlocked"}
            </p>

            {(account.toLowerCase() === owners[door.id] || trustedAccess[door.id]) ? (
              <button
                onClick={() => toggleDoor(door.id)}
                className={`w-full py-3 text-lg font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 transition transform hover:scale-105 ${
                  status[door.id]
                    ? "bg-green-600 hover:bg-green-500 shadow-green-400/50"
                    : "bg-red-600 hover:bg-red-500 shadow-red-400/50"
                }`}
              >
                {status[door.id] ? <Lock size={20} /> : <Unlock size={20} />}
                {status[door.id] ? "UNLOCK" : "LOCK"}
              </button>
            ) : (
              <p className="text-red-400">❌ Not authorized</p>
            )}

            {account.toLowerCase() === owners[door.id] && (
              <div className="mt-6 text-left">
                <h4 className="mb-3 font-semibold">Manage Trusted Users</h4>
                <div className="flex mb-3">
                  <input
                    type="text"
                    placeholder="Add address"
                    value={trustedUser}
                    onChange={(e) => setTrustedUser(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-l-lg bg-gray-800 text-white border border-gray-600"
                  />
                  <button
                    onClick={() => addTrustedUser(door.id)}
                    className="px-4 bg-blue-600 rounded-r-lg hover:bg-blue-500"
                  >
                    Add
                  </button>
                </div>
                <div className="flex">
                  <input
                    type="text"
                    placeholder="Remove address"
                    value={removeUser}
                    onChange={(e) => setRemoveUser(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-l-lg bg-gray-800 text-white border border-gray-600"
                  />
                  <button
                    onClick={() => removeTrustedUserHandler(door.id)}
                    className="px-4 bg-red-600 rounded-r-lg hover:bg-red-500"
                  >
                    Remove
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        ))}
      </main>

      {/* Notifications */}
      <ToastContainer position="bottom-right" autoClose={3000} theme="dark" />
    </div>
  );
}

export default App;
