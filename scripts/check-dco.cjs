#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const repositoryRoot = path.resolve(__dirname, '..');
const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const SIGN_OFF_PATTERN = /^Signed-off-by:\s*(.+?)\s*<([^<>]+)>\s*$/iu;

const BLOCKED_PERSONAL_EMAIL_DOMAINS = new Set([
  'qq.com',
  'vip.qq.com',
  'foxmail.com',
  'gmail.com',
  'googlemail.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'sina.cn',
  'sohu.com',
  'aliyun.com',
  '139.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.co.jp',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'aol.com',
  'yandex.com',
  'mail.com',
  'gmx.com',
  'fastmail.com',
]);

function evaluateCommitEmail(rawEmail) {
  const email = String(rawEmail || '')
    .trim()
    .toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1 || /\s/u.test(email)) {
    return { ok: false, reason: 'invalid_email', email };
  }
  const domain = email.slice(at + 1);
  if (BLOCKED_PERSONAL_EMAIL_DOMAINS.has(domain)) {
    return { ok: false, reason: `blocked_personal_domain:${domain}`, email };
  }
  return { ok: true, email };
}

function commitHasMatchingSignOff({ authorName, authorEmail, message }) {
  const expectedName = String(authorName).trim();
  const expectedEmail = String(authorEmail).trim().toLowerCase();
  return String(message)
    .split(/\r?\n/u)
    .map((line) => SIGN_OFF_PATTERN.exec(line))
    .filter(Boolean)
    .some(
      (match) =>
        match[1].trim() === expectedName && match[2].trim().toLowerCase() === expectedEmail,
    );
}

function git(args) {
  return execFileSync('git', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function verifyCommitEmails(records) {
  const emailFailures = [];
  for (const record of records) {
    const roles = [['author', record.authorEmail]];
    if (record.committerEmail !== undefined) {
      roles.push(['committer', record.committerEmail]);
    }
    for (const [role, rawEmail] of roles) {
      const verdict = evaluateCommitEmail(rawEmail);
      if (!verdict.ok) {
        emailFailures.push(`${record.sha} ${role} <${verdict.email}> (${verdict.reason})`);
      }
    }
  }
  if (emailFailures.length > 0) {
    throw new Error(
      `commits use a blocked personal or invalid email address: ${emailFailures.join(', ')}. ` +
        'Use a GitHub noreply address (*@users.noreply.github.com) or an org email (@aikdna.com).',
    );
  }
}

function verifyCommitRecords(records) {
  verifyCommitEmails(records);
  const failures = records.filter((record) => !commitHasMatchingSignOff(record));
  if (failures.length > 0) {
    const summary = failures
      .map((record) => `${record.sha} (${record.authorName} <${record.authorEmail}>)`)
      .join(', ');
    throw new Error(`commits missing an author-matching Signed-off-by trailer: ${summary}`);
  }
}

function main() {
  const [base, head] = process.argv.slice(2);
  if (!SHA_PATTERN.test(base || '') || !SHA_PATTERN.test(head || '')) {
    throw new Error('DCO base and head must be exact 40-character commit SHAs');
  }
  execFileSync('git', ['merge-base', '--is-ancestor', base, head], {
    cwd: repositoryRoot,
    stdio: 'ignore',
  });
  const commits = git(['rev-list', '--reverse', `${base}..${head}`])
    .split(/\r?\n/u)
    .filter(Boolean);
  if (commits.length === 0) throw new Error('commit range is empty');
  const records = commits.map((sha) => ({
    sha,
    authorName: git(['show', '-s', '--format=%an', sha]),
    authorEmail: git(['show', '-s', '--format=%ae', sha]),
    committerEmail: git(['show', '-s', '--format=%ce', sha]),
    message: git(['show', '-s', '--format=%B', sha]),
  }));
  verifyCommitRecords(records);
  console.log(`DCO and commit email hygiene verified for ${records.length} commit(s).`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`DCO verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  BLOCKED_PERSONAL_EMAIL_DOMAINS,
  commitHasMatchingSignOff,
  evaluateCommitEmail,
  verifyCommitEmails,
  verifyCommitRecords,
};
