/**
 * A request for Kiro (Generate, Ask Kiro) goes to the Kiro the person already has open, never a
 * new one on the side that knows nothing of the conversation (extension/send.js).
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain CommonJS module, no types, deliberately free of the IDE
import { chooseTarget, isKiroChat } from '../extension/send.js';

describe('which terminals have a Kiro CLI chat in them', () => {
  it('sees the ways a person starts one', () => {
    for (const c of ['kiro-cli', 'kiro-cli chat', 'kiro-cli chat --agent doppel', 'kiro-cli --agent doppel',
      'C:\\Users\\me\\AppData\\Local\\Kiro-Cli\\kiro-cli.exe chat "Generate code"', '& "C:\\Kiro-Cli\\kiro-cli.exe"', 'cd app && kiro-cli chat']) {
      expect(isKiroChat(c), c).toBe(true);
    }
  });

  it('ignores one-off commands that end straight away', () => {
    for (const c of ['kiro-cli login', 'kiro-cli whoami', 'kiro-cli update', 'npm test', 'echo kiro-cli-notes']) {
      expect(isKiroChat(c), c).toBe(false);
    }
  });
});

describe('where a request goes', () => {
  it('goes to a Kiro CLI the person has running, before anything else', () => {
    expect(chooseTarget({ runningCli: true, chatAvailable: true })).toBe('cli');
  });
  it('goes to Kiro chat when no CLI is running, and starts a CLI only when there is neither', () => {
    expect(chooseTarget({ runningCli: false, chatAvailable: true })).toBe('chat');
    expect(chooseTarget({ runningCli: false, chatAvailable: false })).toBe('new');
  });
  it('follows the setting when it is pinned', () => {
    expect(chooseTarget({ prefer: 'chat', runningCli: true, chatAvailable: true })).toBe('chat');
    expect(chooseTarget({ prefer: 'cli', runningCli: false, chatAvailable: true })).toBe('new');
    expect(chooseTarget({ prefer: 'chat', runningCli: true, chatAvailable: false })).toBe('cli');
  });
});
