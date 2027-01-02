import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import { BalanceCard } from './BalanceCard';

const props = {
  totalBalance: 1500, pendingBtc: 500,
  bitcoinUnit: 'sats', refreshing: false,
  formatSatoshis: (n: number) => String(n), formatUSD: (n: number) => String(n / 100),
  onChainBalance: 1500, lightningBalance: 0,
  byProtocol: { SPARK: { confirmed: 1000, unconfirmed: 500, total: 1500 } },
  primaryText: '1500', primaryUnitLabel: 'sats', onCycleDenomination: jest.fn(),
};

describe('balance disclosure', () => {
  it('keeps the balance uncluttered: unit inline, tap the amount to change it', () => {
    const screen = render(<BalanceCard {...props} />);
    expect(screen.queryByText('Available bitcoin')).toBeNull();
    expect(screen.queryByText(/Spendable amount depends/)).toBeNull();
    expect(screen.queryByText(/Pending:/)).toBeNull();
    // No separate unit picker row below the amount.
    expect(screen.queryByLabelText(/Change balance unit/)).toBeNull();
    expect(screen.getByText('sats')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Total balance 1500 sats. Tap to change unit.'));
    expect(props.onCycleDenomination).toHaveBeenCalled();
  });

  it('shows no inline unit for fiat, whose figure already carries the symbol', () => {
    const screen = render(<BalanceCard {...props} primaryText="$12.00" primaryUnitLabel="USD" />);
    expect(screen.getByText('$12.00')).toBeTruthy();
    expect(screen.queryByText('USD')).toBeNull();
  });
  it('keeps new availability and network rows private when balances are hidden', () => {
    const screen = render(<BalanceCard {...props} hideAmounts primaryText="••••" primaryUnitLabel="" />);
    fireEvent.press(screen.getByLabelText('Show network balances'));
    expect(screen.queryByText('1000 sats')).toBeNull();
    expect(screen.queryByText('500 sats')).toBeNull();
    expect(screen.queryByText('1500 sats')).toBeNull();
    expect(screen.queryByText('$15')).toBeNull();
  });

  it('lists Bark in the network breakdown like the other layers', () => {
    const screen = render(<BalanceCard {...props} byProtocol={{ ...props.byProtocol, BARK: { confirmed: 700, unconfirmed: 0, total: 700 } }} />);
    fireEvent.press(screen.getByLabelText('Show network balances'));
    expect(screen.getByText('Bark')).toBeTruthy();
    expect(screen.getByText('700 sats')).toBeTruthy();
  });

  it('no longer spells out the dollar-token share, and shows no second spinner during pull-to-refresh', () => {
    const screen = render(<BalanceCard {...props} updating refreshing />);
    expect(screen.getByText('Wallet balance')).toBeTruthy();
    expect(screen.queryByText('Balance so far')).toBeNull();
    expect(screen.queryByText('Total balance')).toBeNull();
    expect(screen.queryByText(/in dollar tokens/)).toBeNull();
    expect(screen.queryByLabelText('Updating balance')).toBeNull();
    expect(screen.queryByText(/Updating…/)).toBeNull();
    expect(screen.queryByLabelText('Refresh balance')).toBeNull(); // pull down to refresh
  });

  it('names an asset the total leaves out, and counts several', () => {
    const screen = render(<BalanceCard {...props} outsideTotal={['0.04 XAUT']} />);
    expect(screen.getByText('+ 0.04 XAUT, not in the total')).toBeTruthy();
    screen.rerender(<BalanceCard {...props} outsideTotal={['0.04 XAUT', '3 GOLD']} />);
    expect(screen.getByText('+ 2 assets, not in the total')).toBeTruthy();
    screen.rerender(<BalanceCard {...props} hideAmounts primaryText="••••" outsideTotal={['0.04 XAUT']} />);
    expect(screen.getByText('Some assets are not in the total')).toBeTruthy();
    expect(screen.queryByText(/XAUT/)).toBeNull();
    screen.rerender(<BalanceCard {...props} />);
    expect(screen.queryByText(/not in the total/)).toBeNull();
  });

  it('keeps the details to where the bitcoin is, and offers none without an account', () => {
    const screen = render(<BalanceCard {...props} outsideTotal={['0.04 XAUT']} lastUpdatedAt={Date.now()} />);
    fireEvent.press(screen.getByLabelText('Show network balances'));
    expect(screen.getByText('Where your bitcoin is')).toBeTruthy();
    expect(screen.getByText('Spark')).toBeTruthy();
    expect(screen.queryByText('Assets')).toBeNull();
    expect(screen.queryByText('Available bitcoin')).toBeNull();
    expect(screen.queryByText(/Updated ·/)).toBeNull();
    screen.rerender(<BalanceCard {...props} byProtocol={undefined} />);
    expect(screen.queryByText(/details/i)).toBeNull();
  });

  it('says it is looking for funds, and where, until a balance is known', () => {
    const screen = render(<BalanceCard {...props} loading />);
    expect(screen.getByText('Looking for your funds')).toBeTruthy();
    screen.rerender(<BalanceCard {...props} loading outsideTotal={['0.04 XAUT']} pendingAccounts={['Spark', 'RGB']} />);
    expect(screen.getByText('Still checking Spark, RGB')).toBeTruthy();
    expect(screen.queryByText(/not in the total/)).toBeNull();
  });
});

test('shows unavailable funds, test funds and a stale balance without opening the details', () => {
  const ui = render(<BalanceCard {...props} stale testBtc={200} />);
  expect(ui.getByText('500 sats not available yet')).toBeTruthy();
  expect(ui.getByText('200 sats in test funds, not in the total')).toBeTruthy();
  expect(ui.getByText('Balance may be incomplete')).toBeTruthy();
  ui.rerender(<BalanceCard {...props} pendingBtc={0} />);
  expect(ui.queryByText(/not available yet|test funds|incomplete/)).toBeNull();
});
test('marks a wallet on test networks, naming only the accounts it has', () => {
  const ui = render(<BalanceCard {...props} testOnly testBtc={1500} testNetworks={{ SPARK: 'Mutinynet', BARK: 'Signet' }} />);
  expect(ui.getByText('Test network · Mutinynet')).toBeTruthy();
  expect(ui.queryByText(/not in the total/)).toBeNull();
  ui.rerender(<BalanceCard {...props} testNetworks={{ SPARK: 'Mutinynet' }} />);
  expect(ui.queryByText(/Test network/)).toBeNull();
});
test('keeps the visible lines private when balances are hidden', () => {
  const ui = render(<BalanceCard {...props} hideAmounts primaryText="••••" testBtc={200} />);
  expect(ui.getByText('Some funds are not available yet')).toBeTruthy();
  expect(ui.getByText('Test funds are not in the total')).toBeTruthy();
  expect(ui.queryByText(/500|200/)).toBeNull();
});
test('shows the Lightning row only while a node is connected', () => {
  const rgb = { RGB: { confirmed: 300, unconfirmed: 0, total: 300 } };
  const off = render(<BalanceCard {...props} byProtocol={rgb} lightningBalance={900} showLightning={false} />);
  fireEvent.press(off.getByLabelText('Show network balances'));
  expect(off.queryByText('Lightning')).toBeNull();
  expect(off.getByText('On-chain')).toBeTruthy();
  const on = render(<BalanceCard {...props} byProtocol={rgb} lightningBalance={900} />);
  fireEvent.press(on.getByLabelText('Show network balances'));
  expect(on.getByText('Lightning')).toBeTruthy();
});
test('says how old the balance is, and keeps the exact time for an incomplete one', () => {
  const ui = render(<BalanceCard {...props} pendingBtc={0} lastUpdatedAt={Date.now() - 125_000} />);
  expect(ui.getByText('Updated 2 min ago')).toBeTruthy();
  fireEvent.press(ui.getByLabelText('Show network balances'));
  expect(ui.queryByText(/Updated ·/)).toBeNull();
  ui.rerender(<BalanceCard {...props} stale lastUpdatedAt={Date.now() - 125_000} />);
  expect(ui.getByText('Balance may be incomplete')).toBeTruthy();
  expect(ui.getByText(/Updated ·/)).toBeTruthy();
  expect(ui.queryByText(/Incoming/)).toBeNull();
});

it('keeps partial amounts visible and names slow accounts in the details only', () => {
  jest.useFakeTimers();
  const screen = render(<BalanceCard {...props} updating pendingAccounts={['Arkade', 'Bark']} />);
  expect(screen.getByText('1500')).toBeTruthy();
  expect(screen.getByLabelText('Balance so far 1500 sats. Tap to change unit.')).toBeTruthy();
  expect(screen.getByLabelText('Updating balance')).toBeTruthy();
  act(() => jest.advanceTimersByTime(12000));
  // Nothing is written under the balance...
  expect(screen.queryByText(/Still syncing/)).toBeNull();
  // ...the slow accounts are named in the details.
  fireEvent.press(screen.getByLabelText('Show network balances'));
  expect(screen.getByText('Still syncing · Arkade, Bark')).toBeTruthy();
  screen.rerender(<BalanceCard {...props} />);
  expect(screen.getByLabelText('Total balance 1500 sats. Tap to change unit.')).toBeTruthy();
  expect(screen.queryByLabelText('Updating balance')).toBeNull();
  screen.unmount();
  jest.useRealTimers();
});
