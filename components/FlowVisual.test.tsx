import React from 'react';
import { render } from '@testing-library/react-native';
import { FlowVisual, type FlowVisualKind } from './FlowVisual';

describe('FlowVisual', () => {
  const kinds: FlowVisualKind[] = ['spark', 'rgb', 'swap', 'bridge'];

  it.each(kinds)('renders %s in active and done states', (kind) => {
    const active = render(<FlowVisual kind={kind} state="active" />);
    expect(active.toJSON()).toBeTruthy();
    active.unmount();

    const done = render(<FlowVisual kind={kind} state="done" />);
    expect(done.toJSON()).toBeTruthy();
    done.unmount();
  });

  it('exposes clear accessibility labels for swap and bridge', () => {
    const swap = render(<FlowVisual kind="swap" state="active" fromNetwork="btc" toNetwork="rgb" />);
    expect(swap.getByLabelText('Swap in progress')).toBeTruthy();

    const bridge = render(<FlowVisual kind="bridge" state="done" fromNetwork="ethereum" toNetwork="spark" />);
    expect(bridge.getByLabelText('Bridge completed')).toBeTruthy();
  });
});
