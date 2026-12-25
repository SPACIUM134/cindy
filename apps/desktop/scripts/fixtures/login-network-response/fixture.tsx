import { LoginPage } from '../../../src/renderer/components/login/LoginPage';
import { mountPage, subscription } from '../../ui-page/harness';

void mountPage({
  host: {
    windowBehavior: {
      onWindowsCloseBehaviorRequested: subscription('windows-close-behavior-requested'),
      onLinuxCloseBehaviorRequested: subscription('linux-close-behavior-requested'),
    },
  },
  render: () => <LoginPage />,
});
