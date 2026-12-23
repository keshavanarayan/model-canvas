import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const changelogPath = path.join(rootDir, 'CHANGELOG.md');

function getGitCommits(limit = 20) {
  try {
    const raw = execSync(`git log -n ${limit} --no-merges --format="%H|%s"`, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return raw
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const [hash, ...rest] = line.split('|');
        return { hash, subject: rest.join('|') };
      });
  } catch (err) {
    console.error('Failed to read git log:', err.message);
    return [];
  }
}

function categorize(subject) {
  const lower = subject.toLowerCase();
  if (/^(feat|add)(\([^)]+\))?:/i.test(lower)) return 'Added';
  if (/^(fix|bug)(\([^)]+\))?:/i.test(lower)) return 'Fixed';
  if (/^(perf|refactor|improve)(\([^)]+\))?:/i.test(lower)) return 'Improved';
  if (/^(chore|build|ci|test)(\([^)]+\))?:/i.test(lower)) return 'Maintenance';
  return 'Changed';
}

function cleanSubject(subject) {
  const cleaned = subject.replace(/^[a-z]+(\([^)]+\))?:\s*/i, '').trim();
  if (!cleaned) return subject;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function ensureUnreleasedSection(content) {
  if (/##\s*\[Unreleased\]/i.test(content)) {
    return content;
  }
  const firstVersionMatch = content.match(/\n##\s*\[\d+\.\d+\.\d+\]/);
  if (firstVersionMatch && firstVersionMatch.index !== undefined) {
    const before = content.slice(0, firstVersionMatch.index);
    const after = content.slice(firstVersionMatch.index);
    return `${before}\n\n## [Unreleased]\n${after}`;
  }
  return `${content.trim()}\n\n## [Unreleased]\n\n`;
}

function updateChangelog() {
  if (!fs.existsSync(changelogPath)) {
    console.error(`CHANGELOG.md not found at ${changelogPath}`);
    process.exit(1);
  }

  let changelogContent = fs.readFileSync(changelogPath, 'utf8');
  changelogContent = ensureUnreleasedSection(changelogContent);

  const args = process.argv.slice(2);
  const isLatestOnly = args.includes('--latest');
  const customMsgIndex = args.indexOf('--message');
  const customTypeIndex = args.indexOf('--type');

  const pendingEntries = [];

  if (customMsgIndex !== -1 && args[customMsgIndex + 1]) {
    const rawMessage = args[customMsgIndex + 1];
    const category = customTypeIndex !== -1 && args[customTypeIndex + 1]
      ? args[customTypeIndex + 1]
      : categorize(rawMessage);
    pendingEntries.push({
      category,
      text: cleanSubject(rawMessage),
    });
  } else {
    const limit = isLatestOnly ? 1 : 20;
    const commits = getGitCommits(limit);
    for (const commit of commits) {
      const subject = commit.subject;
      if (/^chore\(release\)/i.test(subject)) continue;
      const text = cleanSubject(subject);
      if (changelogContent.includes(text)) continue;

      pendingEntries.push({
        category: categorize(subject),
        text,
      });
    }
  }

  const unreleasedHeaderMatch = changelogContent.match(/##\s*\[Unreleased\][^\n]*/i);
  if (!unreleasedHeaderMatch || unreleasedHeaderMatch.index === undefined) {
    console.error('Could not locate [Unreleased] section.');
    process.exit(1);
  }

  const headerEnd = unreleasedHeaderMatch.index + unreleasedHeaderMatch[0].length;
  const afterHeader = changelogContent.slice(headerEnd);
  const nextSectionMatch = afterHeader.match(/\n##\s+\[/);
  const unreleasedEnd = nextSectionMatch && nextSectionMatch.index !== undefined
    ? headerEnd + nextSectionMatch.index
    : changelogContent.length;

  const beforeSection = changelogContent.slice(0, headerEnd);
  let unreleasedBody = changelogContent.slice(headerEnd, unreleasedEnd).trim();
  const afterSection = changelogContent.slice(unreleasedEnd);

  if (pendingEntries.length === 0) {
    console.log('No new entries to add to CHANGELOG.md.');
    return;
  }

  const grouped = {};
  for (const entry of pendingEntries) {
    if (!grouped[entry.category]) {
      grouped[entry.category] = [];
    }
    grouped[entry.category].push(entry.text);
  }

  // Pre-defined category order
  const order = ['Added', 'Fixed', 'Improved', 'Changed', 'Maintenance'];
  for (const cat of Object.keys(grouped)) {
    if (!order.includes(cat)) order.push(cat);
  }

  for (const category of order) {
    const items = grouped[category];
    if (!items || items.length === 0) continue;

    const categoryRegex = new RegExp(`(###\\s*${category}\\s*\\n)`, 'i');
    if (categoryRegex.test(unreleasedBody)) {
      const lines = items.map(item => `- ${item}`).join('\n');
      unreleasedBody = unreleasedBody.replace(categoryRegex, `$1${lines}\n`);
    } else {
      const block = `### ${category}\n${items.map(item => `- ${item}`).join('\n')}`;
      unreleasedBody = unreleasedBody ? `${unreleasedBody}\n\n${block}` : block;
    }
  }

  changelogContent = `${beforeSection}\n\n${unreleasedBody}\n\n${afterSection.trimStart()}`;
  fs.writeFileSync(changelogPath, changelogContent, 'utf8');

  console.log(`Successfully added ${pendingEntries.length} item(s) to CHANGELOG.md under [Unreleased]:`);
  for (const entry of pendingEntries) {
    console.log(`- [${entry.category}] ${entry.text}`);
  }
}

updateChangelog();
