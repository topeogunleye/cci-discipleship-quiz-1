'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

function ruleBlock(source, selector, startAt) {
  const selectorAt = source.indexOf(selector, startAt || 0);
  assert.notEqual(selectorAt, -1, `Missing CSS rule ${selector}`);
  const open = source.indexOf('{', selectorAt);
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  assert.fail(`Unclosed CSS rule ${selector}`);
}

function declarations(source) {
  const result = {};
  for (const match of source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) result[match[1]] = match[2].trim();
  return result;
}

function resolveColor(name, variables) {
  let value = variables[name];
  for (let i = 0; i < 5 && value; i++) {
    const ref = /var\((--[\w-]+)\)/.exec(value);
    if (!ref) break;
    value = variables[ref[1]];
  }
  assert.match(value || '', /^#[\da-f]{6}$/i, `${name} must resolve to a six-digit color`);
  return value.slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255).map(channel =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  ).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(first, second, variables) {
  const luminance = [resolveColor(first, variables), resolveColor(second, variables)].sort((a, b) => b - a);
  return (luminance[0] + 0.05) / (luminance[1] + 0.05);
}

test('automatic and explicit dark palettes match and meet AA text contrast', () => {
  const style = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  const brand = fs.readFileSync(path.join(root, 'brand.css'), 'utf8');
  const brandBase = declarations(ruleBlock(brand, ':root {'));
  const media = '@media (prefers-color-scheme: dark)';
  const autoStyle = declarations(ruleBlock(style, ':root:not([data-theme="light"])', style.indexOf(media)));
  const darkStyle = declarations(ruleBlock(style, ':root[data-theme="dark"]'));
  const autoBrand = declarations(ruleBlock(brand, ':root:not([data-theme="light"])', brand.indexOf(media)));
  const darkBrand = declarations(ruleBlock(brand, ':root[data-theme="dark"]'));
  const pairs = [
    ['--ink', '--bg'],
    ['--ink-secondary', '--bg'],
    ['--muted', '--bg'],
    ['--faint', '--bg'],
    ['--muted', '--surface'],
    ['--faint', '--surface-raised'],
    ['--btn-secondary-ink', '--btn-secondary-bg'],
    ['--accent-ink', '--accent'],
    ['--accent-text', '--bg'],
    ['--link', '--bg'],
    ['--link-hover', '--bg'],
    ['--ok', '--okbg'],
    ['--bad', '--badbg'],
    ['--desktop-quiz-correct-color', '--desktop-quiz-correct-bg'],
    ['--desktop-quiz-wrong-color', '--desktop-quiz-wrong-bg']
  ];
  const componentPairs = [
    ['--line', '--bg'],
    ['--line', '--surface'],
    ['--line-subtle', '--bg'],
    ['--line-subtle', '--surface'],
    ['--btn-secondary-border', '--btn-secondary-bg']
  ];

  for (const [mode, styleTokens, brandTokens] of [
    ['automatic dark mode', autoStyle, autoBrand],
    ['explicit dark mode', darkStyle, darkBrand]
  ]) {
    const variables = Object.assign({}, brandBase, brandTokens, styleTokens);
    for (const [foreground, background] of pairs) {
      assert.ok(contrast(foreground, background, variables) >= 4.5,
        `${mode}: ${foreground} on ${background} must meet WCAG AA`);
    }
    for (const [foreground, background] of componentPairs) {
      assert.ok(contrast(foreground, background, variables) >= 3,
        `${mode}: ${foreground} against ${background} must meet WCAG non-text contrast`);
    }
  }

  for (const name of Object.keys(autoStyle)) {
    if (name.startsWith('--')) assert.equal(autoStyle[name], darkStyle[name], `${name} must match in both dark modes`);
  }
  for (const name of Object.keys(autoBrand)) {
    if (name.startsWith('--')) assert.equal(autoBrand[name], darkBrand[name], `${name} must match in both dark modes`);
  }
});
