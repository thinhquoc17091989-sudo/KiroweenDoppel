/**
 * Where a request for Kiro goes (Generate, and Ask Kiro on the Platform tab).
 *
 * To the Kiro the person is already talking to, never a new one on the side: a fresh Kiro CLI
 * knows nothing of the conversation, and opened in a terminal behind the review window it looked
 * as if nothing happened at all. Kept free of anything from the IDE so it can be tested on its own.
 */

/**
 * Whether a command a terminal ran starts a Kiro CLI chat: `kiro-cli`, `kiro-cli chat …` or
 * `kiro-cli --agent doppel`, with or without a path or `.exe`. Not `kiro-cli login`, `whoami` or
 * any other one-off, which end straight away and cannot take a message.
 */
function isKiroChat(commandLine) {
  return /(^|[\s"'\\/&])kiro-cli(\.exe)?["']?(\s+chat\b|\s+-|\s*$)/i.test(String(commandLine).trim());
}

/**
 * The choice, from what is there: 'cli' (type it into the running Kiro CLI), 'chat' (Kiro's chat,
 * current session) or 'new' (start a Kiro CLI). `prefer` is the doppel.sendTo setting.
 */
function chooseTarget({ prefer = 'auto', runningCli = false, chatAvailable = false }) {
  if (prefer === 'chat') return chatAvailable ? 'chat' : runningCli ? 'cli' : 'new';
  if (runningCli) return 'cli';
  if (prefer === 'cli') return 'new';
  return chatAvailable ? 'chat' : 'new';
}

module.exports = { isKiroChat, chooseTarget };
