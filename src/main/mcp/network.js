// src/main/mcp/network.js - who may reach the MCP server, and how it is addressed.
// Only this computer and private (home or office) network addresses get in;
// the token is still needed on top of that.
const net = require('net');
const os = require('os');
const crypto = require('crypto');

/** An address without IPv6 wrapping: "::ffff:10.0.0.2" is 10.0.0.2. */
function plainAddress(address) {
  const text = String(address || '').replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? mapped[1] : text;
}

function isLoopback(address) {
  const a = plainAddress(address);
  return a === '::1' || (net.isIPv4(a) && a.startsWith('127.'));
}

/** Loopback, or an address that only exists on a local network. */
function isLocalNetwork(address) {
  const a = plainAddress(address);
  if (isLoopback(a)) return true;
  if (net.isIPv4(a)) {
    const [x, y] = a.split('.').map(Number);
    return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  // fc00::/7 (private) and fe80::/10 (link-local)
  return net.isIPv6(a) && /^(f[cd]|fe[89ab])/.test(a);
}

/**
 * Whether a Host or Origin host names this machine the way a local client
 * would: a local address, localhost, or the computer's own name. A web page
 * that points its own domain at this machine (DNS rebinding) sends that
 * domain here, and is refused.
 */
function isLocalHostName(host, computerName = os.hostname()) {
  let name = String(host || '').trim().toLowerCase();
  if (!name) return false;
  name = name.startsWith('[') ? name.slice(1).split(']')[0] : name.replace(/:\d+$/, '');
  if (net.isIP(name)) return isLocalNetwork(name);
  const own = String(computerName || '').toLowerCase();
  return name === 'localhost' || (Boolean(own) && (name === own || ['local', 'lan', 'home', 'home.arpa', 'localdomain'].some(end => name === `${own}.${end}`)));
}

function isLocalOrigin(origin, computerName) {
  try {
    return isLocalHostName(new URL(origin).host, computerName);
  } catch {
    return false; // "null", file:// and the like
  }
}

/** This computer's addresses on its local networks, Ethernet and Wi-Fi before virtual adapters. */
function lanAddresses(interfaces = os.networkInterfaces()) {
  const virtual = /virtual|vethernet|vmware|docker|wsl|hyper-v|loopback|tailscale|zerotier|vpn/i;
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const item of list || []) {
      const ipv4 = item.family === 'IPv4' || item.family === 4;
      if (!ipv4 || item.internal || !isLocalNetwork(item.address) || item.address.startsWith('169.254.')) continue;
      found.push({ name, address: item.address, virtual: virtual.test(name) });
    }
  }
  return found.sort((a, b) => a.virtual - b.virtual).map(({ name, address }) => ({ name, address }));
}

const newToken = () => crypto.randomBytes(32).toString('base64url');

/** Compares tokens without giving away, by timing, how much of one was right. */
function tokenMatches(given, expected) {
  if (!given || !expected) return false;
  const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

module.exports = { isLoopback, isLocalNetwork, isLocalHostName, isLocalOrigin, lanAddresses, newToken, tokenMatches };
