// src/main/utils/userAgent.js - how Antler names itself to the sites it
// talks to. e621 asks for the real program version and who is using it.
const { version } = require('../../../package.json');

/** "Antler/1.12.0", or "Antler/1.12.0 (note)". */
function userAgent(note = '') {
  return note ? `Antler/${version} (${note})` : `Antler/${version}`;
}

module.exports = { userAgent, version };
