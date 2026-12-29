const FOLDERS = [
  'tests?',
  '__tests?__',
  '__mocks__',
  '__snapshots__',
  'e2e',
  'cypress',
  'testdata',
  '[^/]+[-_]tests',
  '(unit|integration|functional|acceptance|smoke|e2e)[-_]tests?',
  String.raw`[^/]+\.[cm]?[jt]sx?-snapshots`,
];
const CODE = '([cm]?[jt]sx?|vue|svelte|astro|coffee|php|py|rb|go|rs|dart|lua|sh)';
const COMPILED = '(java|kts?|groovy|scala|cs|fs|vb|swift|php|mm?|cc|cpp|cxx|dart)';

const anyCase = [
  `(^|/)(${FOLDERS.join('|')})/`,
  String.raw`(^|/)spec/(.*/)?[^/]+\.rb$`,
  String.raw`\.(test|spec|e2e|cy|test-d|(e2e|int|integration)-(test|spec))\.${CODE}$`,
  String.raw`(^|/)(test_[^/]*|[^/]+_test|tests|conftest)\.(pyi?|ipynb)$`,
  String.raw`(^|/)test_[^/]*\.(rb|c|cc|cpp|cxx|lua|jl|sh)$`,
  String.raw`_test\.(go|exs?|rb|dart|c|cc|cpp|cxx|lua|cljc?|rs|zig|jl|sh|[jt]sx?)$`,
  String.raw`_spec\.(rb|lua|[jt]sx?)$`,
  String.raw`\.(snap|bats)$`,
].map((rule) => new RegExp(rule, 'i'));

/** `OrderTests` and `Shop.Test`, where only the capital tells them from `contests` and `latest`. */
const CAPITAL = '([A-Za-z0-9_.-]Tests|([a-z0-9_.-]|UI)Test)';
const byCapital = [new RegExp(`${CAPITAL}/`), new RegExp(String.raw`(${CAPITAL}|(^|/)Tests)\.${COMPILED}$`)];

export const isTestFile = (path: string) => [...anyCase, ...byCapital].some((rule) => rule.test(path));
