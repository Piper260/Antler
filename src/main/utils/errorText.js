// src/main/utils/errorText.js - what a failed request is shown as: the
// friendly summary, then what actually happened (the site's status, the
// network error), so one failure can be told from another without the log.

/** "Authentication failed. Check ... - E621 API Error: 401 Unauthorized" */
function errorText(error) {
  if (!error) return 'Unknown error';
  const friendly = error.userMessage;
  const raw = error.message || String(error);
  const parts = [friendly || raw];
  if (friendly && raw && raw !== friendly && !friendly.includes(raw)) parts.push(raw);
  if (error.status && !parts.join(' ').includes(String(error.status))) parts.push(`HTTP ${error.status}`);
  return parts.join(' - ');
}

module.exports = { errorText };
