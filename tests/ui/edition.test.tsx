/** The trial build names itself wherever the user looks; the ordinary Meyar is as it was. */
import './setup';
import React from 'react';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/renderer/App';
import { harness } from './harness';

afterEach(() => cleanup());

for (const [version, name, brand] of [
  ['0.9.35-sinaq.2', 'Meyar Sinaq', 'MMeyar Sinaq0.9.35-sinaq.2'],
  ['0.9.35', 'Meyar', 'MMeyar'],
] as const)
  test(`${version}: the welcome, the title bar and the settings say "${name}"`, async () => {
    const h = harness({ version });
    try {
      const first = render(<App />);
      await screen.findByRole('heading', { name: `${name}-a xoş gəlmisiniz` });
      first.unmount();
      h.run({ type: 'company.create', name: 'Sınaq MMC', taxId: '1234567890', vatPayer: true });
      render(<App />);
      const user = userEvent.setup();
      await screen.findByRole('navigation', { name: 'Əsas menyu' });
      const shown = () => document.querySelector('.titlebar .brand')!;
      await waitFor(() => assert.equal(shown().textContent, brand));
      assert.equal(shown().classList.contains('trial'), name !== 'Meyar');
      await user.click(screen.getByRole('button', { name: 'Müəssisə' }));
      await user.click(screen.getByRole('menuitem', { name: 'Şirkət və dövrün bağlanması' }));
      await waitFor(() =>
        assert.equal(
          document.querySelector('.panel-foot')?.textContent?.trim(),
          `${name} ${version}`,
        ),
      );
    } finally {
      h.close();
    }
  });
