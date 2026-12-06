'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  commitHasMatchingSignOff,
  evaluateCommitEmail,
  verifyCommitEmails,
  verifyCommitRecords,
} = require('../../scripts/check-dco.cjs');

const valid = {
  sha: 'a'.repeat(40),
  authorName: 'KDNA Contributor',
  authorEmail: 'contributor@example.com',
  message: 'feat: add an integration\n\nSigned-off-by: KDNA Contributor <contributor@example.com>',
};

test('DCO accepts an author-matching trailer', () => {
  assert.equal(commitHasMatchingSignOff(valid), true);
  assert.doesNotThrow(() => verifyCommitRecords([valid]));
});

test('DCO compares email case-insensitively', () => {
  assert.equal(
    commitHasMatchingSignOff({
      ...valid,
      message:
        'fix: preserve identity\n\nSigned-off-by: KDNA Contributor <CONTRIBUTOR@example.com>',
    }),
    true,
  );
});

for (const hostile of [
  { name: 'a missing trailer', message: 'feat: unsigned change' },
  {
    name: 'a different author name',
    message: 'feat: wrong name\n\nSigned-off-by: Another Person <contributor@example.com>',
  },
  {
    name: 'a different author email',
    message: 'feat: wrong email\n\nSigned-off-by: KDNA Contributor <other@example.com>',
  },
  {
    name: 'a malformed trailer',
    message: 'feat: malformed\n\nSigned-off-by KDNA Contributor <contributor@example.com>',
  },
]) {
  test(`DCO rejects ${hostile.name}`, () => {
    const record = { ...valid, message: hostile.message };
    assert.equal(commitHasMatchingSignOff(record), false);
    assert.throws(() => verifyCommitRecords([record]), /missing an author-matching Signed-off-by/u);
  });
}

test('commit email hygiene allows GitHub noreply, org, and non-personal domains', () => {
  for (const email of [
    '283974009+aikdna@users.noreply.github.com',
    'noreply@github.com',
    'team@aikdna.com',
    'contributor@example.com',
  ]) {
    assert.equal(evaluateCommitEmail(email).ok, true, email);
  }
  assert.doesNotThrow(() =>
    verifyCommitRecords([
      {
        sha: 'b'.repeat(40),
        authorName: 'aikdna',
        authorEmail: '283974009+aikdna@users.noreply.github.com',
        committerEmail: 'noreply@github.com',
        message:
          'chore: hygiene\n\nSigned-off-by: aikdna <283974009+aikdna@users.noreply.github.com>',
      },
    ]),
  );
});

for (const blocked of [
  '123456@qq.com',
  'author@gmail.com',
  'author@163.com',
  'author@126.com',
  'author@foxmail.com',
  'author@icloud.com',
  'author@outlook.com',
  'author@hotmail.com',
  'not-an-email',
]) {
  test(`commit email hygiene rejects personal or invalid author email: ${blocked}`, () => {
    assert.equal(evaluateCommitEmail(blocked).ok, false);
    assert.throws(
      () =>
        verifyCommitRecords([
          {
            sha: 'c'.repeat(40),
            authorName: 'Author',
            authorEmail: blocked,
            committerEmail: '283974009+aikdna@users.noreply.github.com',
            message: `chore: test\n\nSigned-off-by: Author <${blocked}>`,
          },
        ]),
      /blocked personal or invalid email/u,
    );
  });
}

test('commit email hygiene rejects personal committer email even when author email is clean', () => {
  assert.throws(
    () =>
      verifyCommitEmails([
        {
          sha: 'd'.repeat(40),
          authorName: 'aikdna',
          authorEmail: '283974009+aikdna@users.noreply.github.com',
          committerEmail: 'person@qq.com',
          message:
            'chore: test\n\nSigned-off-by: aikdna <283974009+aikdna@users.noreply.github.com>',
        },
      ]),
    /committer <person@qq\.com> \(blocked_personal_domain:qq\.com\)/u,
  );
});
