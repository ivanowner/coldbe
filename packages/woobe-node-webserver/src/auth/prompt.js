/**
 * Terminal prompts for secret capture.
 *
 * The login secret (email + password) is entered through the terminal, not a
 * web form. Passwords are captured with echo disabled (masked), so they never
 * appear on screen, in scrollback, or in shell history.
 */

import readline from 'node:readline';

/**
 * Visible prompt (for the email address).
 * @param {string} question
 * @returns {Promise<string>}
 */
export function promptVisible(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

/**
 * Hidden prompt with masked echo. Reads one line from a TTY, printing `*`
 * per character. Throws if stdin is not a TTY — the secret must come from an
 * interactive terminal, never from a pipe or env var.
 *
 * @param {string} question
 * @returns {Promise<string>}
 */
export async function promptHidden(question) {
  if (!process.stdin.isTTY) {
    throw new Error('secret input requires an interactive terminal (TTY)');
  }

  const input = process.stdin;
  const output = process.stderr;

  const wasRaw = input.isRaw ?? false;
  if (input.setRawMode) {
    input.setRawMode(true);
    input.resume();
  }

  await new Promise((resolve) => {
    output.write(question);
    const buffer = [];
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          input.removeListener('data', onData);
          output.write('\n');
          resolve();
          return;
        }
        if (char === '') {
          // Ctrl-C
          input.removeListener('data', onData);
          output.write('\n');
          process.exit(130);
        }
        buffer.push(char);
        output.write('*');
      }
    };
    input.on('data', onData);
  });

  if (input.setRawMode && !wasRaw) {
    input.setRawMode(false);
  }
  if (!input.isTTY) {
    input.pause();
  }
  return buffer.join('');
}
