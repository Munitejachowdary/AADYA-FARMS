import test from 'node:test';
import { close } from './support/app.mjs';
import { deviceTests } from './support/device-tests.mjs';

test.after(close);
deviceTests('row');
