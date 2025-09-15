import React, { useEffect, useState } from "react";
import Web3 from "web3";
import { contractABI, contractAddress } from "./contractABI";

const doors = [
  { id: 1, name: "Front Door" },
  { id: 2, name: "Office Door" },
  { id: 3, name: "Garage Door" }
];

// BLE UUIDs (must match ESP32 code)
const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const CHARACTERISTIC_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

function App() {
  const [account, setAccount] = useState("");
  const [contract, setContract] = useState(null);
  const [status, setStatus] = useState({});
  const [owners, setOwners] = useState({});
  const [trustedAccess, setTrustedAccess] = useState({});
  const [trustedUser, setTrustedUser] = useState("");
  const [removeUser, setRemoveUser] = useState("");
  const [bluetoothDevice, setBluetoothDevice] = useState(null);
  const [bluetoothCharacteristic, setBluetoothCharacteristic] = useState(null);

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
          alert("❌ Error connecting MetaMask: " + err.message);
        }
      } else {
        alert("❌ MetaMask not detected!");
      }
    };

    init();
  }, []);

  // ✅ Bluetooth connection
  const connectBluetooth = async () => {
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ name: "SmartDoor" }],
        optionalServices: [SERVICE_UUID]
      });

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE_UUID);
      const characteristic = await service.getCharacteristic(CHARACTERISTIC_UUID);

      setBluetoothDevice(device);
      setBluetoothCharacteristic(characteristic);

      alert("✅ Connected to SmartDoor via Bluetooth");
    } catch (error) {
      alert("❌ Bluetooth failed: " + error.message);
    }
  };

  // ✅ Send command to Bluetooth
  const sendBluetoothCommand = async (command) => {
    if (!bluetoothCharacteristic) {
      alert("❌ Connect to Bluetooth first!");
      return;
    }
    try {
      const encoder = new TextEncoder();
      await bluetoothCharacteristic.writeValue(encoder.encode(command));
      console.log(`✅ Sent command: ${command}`);
    } catch (err) {
      alert("❌ Failed to send command: " + err.message);
    }
  };

  const toggleDoor = async (doorId) => {
    try {
      await contract.methods.toggleDoor(doorId).send({ from: account });
      const updatedStatus = await contract.methods.getStatus(doorId).call();
      setStatus((prev) => ({ ...prev, [doorId]: updatedStatus }));

      // ✅ Send Bluetooth command
      const command = updatedStatus ? "LOCK" : "UNLOCK";
      await sendBluetoothCommand(command);
    } catch (err) {
      alert("❌ Transaction failed: " + err.message);
    }
  };

  const addTrustedUser = async (doorId) => {
    if (!trustedUser) {
      alert("Enter a valid address.");
      return;
    }
    try {
      await contract.methods.addTrustedUser(doorId, trustedUser).send({ from: account });
      alert(`✅ ${trustedUser} now has access to Door ${doorId}`);
    } catch (err) {
      alert("❌ Failed to add trusted user: " + err.message);
    }
  };

  const removeTrustedUser = async (doorId) => {
    if (!removeUser) {
      alert("Enter an address to remove.");
      return;
    }
    try {
      await contract.methods.removeTrustedUser(doorId, removeUser).send({ from: account });
      alert(`✅ Removed access for ${removeUser} from Door ${doorId}`);
    } catch (err) {
      alert("❌ Failed to remove user: " + err.message);
    }
  };

  return (
    <div style={{ padding: 30, fontFamily: "Arial", textAlign: "center" }}>
      <h2>🔐 Universal Key</h2>
      <p><strong>Connected Wallet:</strong> {account}</p>

      {/* ✅ Bluetooth Button */}
      <button
        onClick={connectBluetooth}
        style={{
          padding: "10px 20px",
          marginBottom: "20px",
          fontSize: "16px",
          borderRadius: "8px",
          backgroundColor: "#007bff",
          color: "white",
          border: "none",
          cursor: "pointer"
        }}
      >
        Connect
      </button>
      <hr />

      {doors.map((door) => (
        <div key={door.id} style={{ marginBottom: 40 }}>
          <h3>{door.name}</h3>
          <p>Status: {status[door.id] ? "🔒 Locked" : "🔓 Unlocked"}</p>

          {(account.toLowerCase() === owners[door.id] || trustedAccess[door.id]) ? (
            <button
              onClick={() => toggleDoor(door.id)}
              style={{
                padding: "10px 25px",
                fontSize: "16px",
                borderRadius: "8px",
                backgroundColor: status[door.id] ? "#28a745" : "#dc3545",
                color: "white",
                border: "none",
                cursor: "pointer"
              }}
            >
              {status[door.id] ? "UNLOCK" : "LOCK"}
            </button>
          ) : (
            <p style={{ color: "red" }}>❌ You are not authorized</p>
          )}

          {account.toLowerCase() === owners[door.id] && (
            <div style={{ marginTop: 20 }}>
              <div style={{ marginBottom: 10 }}>
                <input
                  type="text"
                  placeholder="Add trusted user address"
                  value={trustedUser}
                  onChange={(e) => setTrustedUser(e.target.value)}
                  style={{ width: "300px", padding: "8px", marginRight: "10px" }}
                />
                <button
                  onClick={() => addTrustedUser(door.id)}
                  style={{
                    padding: "8px 15px",
                    borderRadius: "6px",
                    backgroundColor: "#007bff",
                    color: "white",
                    border: "none",
                    cursor: "pointer"
                  }}
                >
                  Add Trusted User
                </button>
              </div>
              <div>
                <input
                  type="text"
                  placeholder="Remove trusted user address"
                  value={removeUser}
                  onChange={(e) => setRemoveUser(e.target.value)}
                  style={{ width: "300px", padding: "8px", marginRight: "10px" }}
                />
                <button
                  onClick={() => removeTrustedUser(door.id)}
                  style={{
                    padding: "8px 15px",
                    borderRadius: "6px",
                    backgroundColor: "#dc3545",
                    color: "white",
                    border: "none",
                    cursor: "pointer"
                  }}
                >
                  Remove Trusted User
                </button>
              </div>
            </div>
          )}
          <hr />
        </div>
      ))}
    </div>
  );
}

export default App;
