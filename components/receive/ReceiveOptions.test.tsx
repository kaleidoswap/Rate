import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { ReceiveOptions } from './ReceiveOptions';
import { lightningDestinations, universalChains, type ReceiveAccountInfo } from '../../utils/receive-routes';

const accounts: ReceiveAccountInfo[] = [
  { account: 'SPARK', chain: 'regtest' },
  { account: 'ARKADE', chain: 'mutinynet' },
  { account: 'BARK', chain: 'mutinynet' },
];

function setup(props: Partial<React.ComponentProps<typeof ReceiveOptions>> = {}) {
  const fns = { onMethod: jest.fn(), onDestination: jest.fn(), onChain: jest.fn(), onOpen: jest.fn(), onClose: jest.fn() };
  const screen = render(<ReceiveOptions visible summary="Lightning to Spark" methods={['universal', 'lightning', 'onchain']} method="lightning"
    destinations={lightningDestinations(accounts, {})} destination="SPARK" amountSats={0}
    accountLabel={account => account.toLowerCase()} {...fns} {...props} />);
  return { screen, ...fns };
}

test('the closed row names the current choices and opens the sheet', () => {
  const { screen, onOpen } = setup({ visible: false });
  expect(screen.queryByText('The sender pays with')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Options, Lightning to Spark', expanded: false }));
  expect(onOpen).toHaveBeenCalled();
});

test('each setting shows its value and only its own choices, then returns to the settings', () => {
  const { screen, onDestination, onMethod, onClose } = setup();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.press(screen.getByLabelText('You receive in: Spark. Change'));
  expect(screen.queryByText('On-chain')).toBeNull();
  expect(screen.getByText('Lands in your Bark balance · needs an amount. Add an amount first.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Arkade, Mutinynet/));
  expect(onDestination).toHaveBeenCalledWith('ARKADE');

  fireEvent.press(screen.getByLabelText('The sender pays with: Lightning. Change'));
  expect(screen.queryByLabelText(/^Arkade/)).toBeNull();
  fireEvent.press(screen.getByText('On-chain'));
  expect(onMethod).toHaveBeenCalledWith('onchain');
  expect(screen.getByLabelText('The sender pays with: Lightning. Change')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

test('a list can be left without choosing', () => {
  const { screen, onMethod } = setup();
  fireEvent.press(screen.getByLabelText('The sender pays with: Lightning. Change'));
  fireEvent.press(screen.getByLabelText('Back to options'));
  expect(screen.getByLabelText('You receive in: Spark. Change')).toBeTruthy();
  expect(onMethod).not.toHaveBeenCalled();
});

test('the universal code separates its network from its Lightning account', () => {
  const { screen, onChain, onDestination } = setup({
    method: 'universal', chains: universalChains(accounts), chain: 'mutinynet', amountSats: 1000,
    destinations: lightningDestinations(accounts.filter(a => a.chain === 'mutinynet'), {}), destination: 'BARK',
  });
  fireEvent.press(screen.getByLabelText('Network: Mutinynet. Change'));
  fireEvent.press(screen.getByLabelText(/^Regtest/));
  expect(onChain).toHaveBeenCalledWith('regtest');
  fireEvent.press(screen.getByLabelText('You receive Lightning in: Bark. Change'));
  expect(screen.getByText(/^This is for Lightning payments/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Arkade/));
  expect(onDestination).toHaveBeenCalledWith('ARKADE');
});

test('a single network is not a setting, and Lightning left out of the code says so', () => {
  const { screen } = setup({ method: 'universal', chains: universalChains([accounts[0]]), destination: null });
  expect(screen.queryByText('Network')).toBeNull();
  expect(screen.getByLabelText('You receive Lightning in: Not included. Change')).toBeTruthy();
});

test('a single choice is still shown, but does not open a list', () => {
  const { screen } = setup({ methods: ['lightning'], destinations: lightningDestinations([accounts[0]], {}), children: <Text>More settings</Text> });
  expect(screen.getByLabelText('The sender pays with: Lightning')).toBeTruthy();
  expect(screen.getByLabelText('You receive in: Spark')).toBeTruthy();
  expect(screen.queryByLabelText(/Change$/)).toBeNull();
  expect(screen.getByText('More settings')).toBeTruthy();
});

test('uses the account icon resolver', () => {
  const iconFor = jest.fn((account: string) => account.toLowerCase());
  setup({ methods: ['universal', 'ark'], method: 'ark', destination: 'ARKADE', iconFor, methodIcons: { ark: ['arkade', 'bark'] } });
  expect(iconFor).toHaveBeenCalledWith('ARKADE');
});
