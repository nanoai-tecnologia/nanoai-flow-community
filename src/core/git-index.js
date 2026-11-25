import { promises as fs } from 'node:fs';

// A copy of the index for a throwaway GIT_INDEX_FILE keeps the original's
// times. Git trusts an entry's stat only for a file older than the index file
// (racy git, second granularity): with a fresh mtime on the copy, a file
// rewritten in the same second as the index, with the same size, looked
// unchanged, and the content tree / checkpoint missed it (flaky on fast CI;
// tests/git-index-copy.test.js). Node keeps milliseconds, so the copy can only
// come out older than the original: more entries are re-read, never fewer.
// A copy whose times could not be set is removed and the error thrown: the
// content tree then records nothing, and the checkpoint starts from an empty
// index (every file hashed); neither trusts a fresh mtime.
export async function copyIndex(source, target) {
  await fs.copyFile(source, target);
  try {
    const stat = await fs.stat(source);
    await fs.utimes(target, stat.atime, stat.mtime);
  } catch (error) {
    await fs.rm(target, { force: true });
    throw error;
  }
}
