/*
 * =============================================================================
 * hostinfo.js
 * =============================================================================
 *
 * PURPOSE:
 *   Finds this computer's Wi-Fi/LAN address for the "Open on phone" QR code.
 *
 *   Inside Docker, server.js only sees Docker's internal addresses (172.x),
 *   which a phone can't open. So docker-compose.yml runs this small script in
 *   its own container on the HOST network, where it can see the real Wi-Fi
 *   address. Every few seconds it writes the address to a file on a shared
 *   volume, and server.js reads it in GET /api/share-url.
 *
 *   It re-checks all the time, so switching Wi-Fi or hotspot just works.
 *
 * TALKS TO:
 *   - server.js → reads HOSTINFO_FILE
 *   - docker-compose.yml → the "hostinfo" service (network_mode: host)
 *
 * NOTE: on Docker Desktop (Windows/macOS) the "host" network is a hidden VM,
 *       so the address found here is the VM's. Set PUBLIC_URL in .env there.
 * =============================================================================
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FILE = process.env.HOSTINFO_FILE || "/data/hostinfo/host.json";
const EVERY_MS = 5000;

// Virtual interfaces that a phone can't reach
const SKIP_IFACE = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|wg|tailscale|zt|cni|flannel|cali|kube)/i;

function isPrivate(ip) {
  return (
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  );
}

function rank(name) {
  if (/^(wl|wlan|wifi|en0)/i.test(name)) return 0; // Wi-Fi first
  if (/^(en|eth)/i.test(name)) return 1; // then wired
  return 2;
}

function findLanHosts() {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !SKIP_IFACE.test(name))
    .flatMap(([name, addrs]) =>
      (addrs || [])
        .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
        .map((a) => ({ name, address: a.address }))
    )
    .sort((a, b) => rank(a.name) - rank(b.name) || Number(isPrivate(b.address)) - Number(isPrivate(a.address)))
    .map((a) => a.address);
}

let last = "";
function update() {
  const lanHosts = findLanHosts();
  const json = JSON.stringify({ lanHosts, updatedAt: Date.now() });
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, json);
    fs.renameSync(`${FILE}.tmp`, FILE); // atomic, so the server never reads half a file
  } catch (err) {
    console.error("Could not write host info:", err.message);
    return;
  }
  const now = lanHosts.join(", ") || "(none)";
  if (now !== last) {
    console.log(`This computer's LAN address: ${now}`);
    last = now;
  }
}

update();
setInterval(update, EVERY_MS);
