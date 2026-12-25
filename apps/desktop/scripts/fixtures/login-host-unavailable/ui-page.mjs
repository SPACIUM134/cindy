import assert from 'node:assert/strict';

const REASONS = [
  'HOST_PROFILE_IN_USE_BY_DESKTOP',
  'HOST_ACCOUNT_MISMATCH',
  'HOST_DATABASE_LOCKED',
  'HOST_DATABASE_UNAVAILABLE',
  'HOST_SIGN_IN_SERVICE_UNREACHABLE',
  'HOST_START_FAILED',
];

export default {
  name: 'login-host-unavailable',
  entry: './fixture.tsx',
  viewport: { width: 1040, height: 760 },
  real: 'LoginPage, LoginStage, the error panel for a Host that did not start, and its localized reasons',
  notCovered: 'Host startup and the loaded sign-in providers are simulated. No credentials are entered or submitted.',
  stubs: {
    'src/renderer/hooks/useLogin': `export const useLogin = () => ({
      isLoading: false, errorCode: null,
      loginState: {
        step: 'identifier',
        providers: { region: 'global', attribution: 'email', email: true, phone: false, social: [] },
      },
      hostUnavailableReason: window.__uiPage.ctx.data.reason,
      dispatch: async () => false, dispatchWithResult: async () => ({ success: false, code: null }),
      clearError: () => {},
    });`,
  },
  cases: Object.fromEntries(REASONS.map(reason => [
    reason === 'HOST_DATABASE_UNAVAILABLE' ? 'default' : reason.toLowerCase().replaceAll('_', '-'),
    { about: `The Host did not start: ${reason}`, data: { reason } },
  ])),
  async check(page, ui) {
    const panel = page.getByTestId('login-panel-host-unavailable');
    await panel.waitFor();
    await page.getByText(await ui.t('login.hostUnavailable.title'), { exact: true }).waitFor();
    const { reason } = ui.data;
    assert.ok(REASONS.includes(reason), 'unknown Host failure reason');
    const occupied = reason === 'HOST_PROFILE_IN_USE_BY_DESKTOP';
    const assertNoBypass = async () => {
      assert.equal(await page.getByTestId('login-skip-entry').count(), 0);
      assert.equal(await page.getByTestId('login-local-mode').count(), 0);
    };
    const identifier = page.getByTestId('login-panel-identifier');
    const recovery = page.getByTestId('login-host-recovery-sign-in');
    await assertNoBypass();
    assert.equal(await identifier.count(), 0);
    await ui.capture('panel', { locator: panel });

    const buttons = panel.getByRole('button', { includeHidden: true });
    assert.equal(await buttons.count(), occupied ? 0 : 1, 'unexpected Host panel button count');
    assert.equal(await recovery.count(), occupied ? 0 : 1, 'unexpected recovery sign-in identity');
    if (occupied) return;

    const label = await ui.t('login.signIn');
    const signIn = recovery.and(panel.getByRole('button', { name: label, exact: true }));
    assert.equal(await signIn.count(), 1, 'expected the named recovery button inside the Host panel');
    assert.equal((await signIn.innerText()).trim(), label);
    assert.ok(await signIn.isVisible());
    assert.ok(await signIn.isEnabled());
    await signIn.click();
    await identifier.waitFor();
    await panel.waitFor({ state: 'hidden' });
    await assertNoBypass();
    await identifier.getByRole('button', { name: await ui.t('login.back'), exact: true }).waitFor();
    await identifier.getByRole('textbox').waitFor();
    await ui.capture('recovery', { locator: identifier });
  },
};
