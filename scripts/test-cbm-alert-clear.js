/**
 * Verify CBM condition evaluation clears alerts when readings return to normal.
 * Run: node scripts/test-cbm-alert-clear.js
 */
const assert = require('assert');
const cbmEvaluator = require('../services/cbmEvaluator');

const { conditionMet } = cbmEvaluator;

function check(name, rule, value, expected) {
  const got = conditionMet(rule, value);
  assert.strictEqual(got, expected, `${name}: expected ${expected}, got ${got} for value=${value}`);
  console.log(`✓ ${name}`);
}

// Screenshot case: Air Flow outside 300–350, reading 335 → NOT exceeded
check(
  'OUTSIDE mid-range is not met',
  { operator: 'OUTSIDE', value1: '300', value2: '350', data_type: 'REAL4' },
  '335',
  false,
);
check(
  'OUTSIDE below range is met',
  { operator: 'OUTSIDE', value1: '300', value2: '350', data_type: 'REAL4' },
  '280',
  true,
);
check(
  'OUTSIDE above range is met',
  { operator: 'OUTSIDE', value1: '300', value2: '350', data_type: 'REAL4' },
  '400',
  true,
);

// Screenshot case: Flame is false, reading True → NOT exceeded
check(
  'IS_FALSE with True is not met',
  { operator: 'IS_FALSE', data_type: 'BOOLEAN' },
  'True',
  false,
);
check(
  'IS_FALSE with False is met',
  { operator: 'IS_FALSE', data_type: 'BOOLEAN' },
  'False',
  true,
);

// Infer family when data_type missing (stuck-latch heal path)
check(
  'OUTSIDE without data_type still evaluates',
  { operator: 'OUTSIDE', value1: 300, value2: 350 },
  335,
  false,
);
check(
  'IS_FALSE without data_type still evaluates',
  { operator: 'IS_FALSE' },
  true,
  false,
);

console.log('\nAll CBM clear-condition checks passed.');
