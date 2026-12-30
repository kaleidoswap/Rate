import React from 'react';
import { render } from '@testing-library/react-native';
import { FlowVisual, resolvePaymentVisual, type FlowVisualKind } from './FlowVisual';

describe('FlowVisual', () => {
  const kinds: FlowVisualKind[] = ['spark', 'arkade', 'bark', 'rgb', 'lightning', 'onchain', 'swap', 'bridge'];

  it.each(kinds)('renders %s in active and done states', (kind) => {
    const active = render(<FlowVisual kind={kind} state="active" />);
    expect(active.toJSON()).toBeTruthy();
    active.unmount();

    const done = render(<FlowVisual kind={kind} state="done" />);
    expect(done.toJSON()).toBeTruthy();
    done.unmount();
  });

  it('exposes clear accessibility labels for swap, bridge, and protocol visuals', () => {
    const swap = render(<FlowVisual kind="swap" state="active" fromNetwork="btc" toNetwork="rgb" />);
    expect(swap.getByLabelText('Swap in progress')).toBeTruthy();

    const bridge = render(<FlowVisual kind="bridge" state="done" fromNetwork="ethereum" toNetwork="spark" />);
    expect(bridge.getByLabelText('Bridge completed')).toBeTruthy();

    const arkade = render(<FlowVisual kind="arkade" state="done" />);
    expect(arkade.getByLabelText('Arkade payment completed')).toBeTruthy();
  });

  it('resolves account and rail to consistent protocol visuals without spurious LN badges', () => {
    expect(resolvePaymentVisual('Arkade', 'Ark')).toEqual({ kind: 'arkade', subNetwork: undefined });
    expect(resolvePaymentVisual('Arkade', 'Lightning')).toEqual({ kind: 'arkade', subNetwork: 'lightning' });
    expect(resolvePaymentVisual('Arkade', 'Bitcoin L1')).toEqual({ kind: 'arkade', subNetwork: 'onchain' });
    expect(resolvePaymentVisual('Spark', 'Spark')).toEqual({ kind: 'spark', subNetwork: undefined });
    expect(resolvePaymentVisual('Spark', 'Lightning')).toEqual({ kind: 'spark', subNetwork: 'lightning' });
    expect(resolvePaymentVisual('Bark', 'Bark')).toEqual({ kind: 'bark', subNetwork: undefined });
    expect(resolvePaymentVisual('RGB on this phone', 'RGB')).toEqual({ kind: 'rgb', subNetwork: undefined });
    expect(resolvePaymentVisual('RGB Lightning node', 'Lightning')).toEqual({ kind: 'rgb', subNetwork: 'lightning' });
    expect(resolvePaymentVisual(undefined, 'Bitcoin L1')).toEqual({ kind: 'onchain', subNetwork: undefined });
    expect(resolvePaymentVisual(undefined, 'Lightning')).toEqual({ kind: 'lightning', subNetwork: undefined });
  });
});
