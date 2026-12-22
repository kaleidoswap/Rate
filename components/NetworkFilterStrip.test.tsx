import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { NetworkFilterStrip } from './NetworkFilterStrip';

jest.mock('./NetworkIcon', () => ({ NetworkIcon: () => null }));

describe('NetworkFilterStrip', () => {
  it('hides itself when fewer than two concrete layers exist', () => {
    const { toJSON } = render(
      <NetworkFilterStrip
        options={[
          { id: 'all', label: 'All' },
          { id: 'SPARK', label: 'Spark', networkIcon: 'SPARK' },
        ]}
        value="all"
        onChange={jest.fn()}
      />
    );
    expect(toJSON()).toBeNull();
  });

  it('renders pills and notifies selection when two or more layers exist', () => {
    const onChange = jest.fn();
    const screen = render(
      <NetworkFilterStrip
        options={[
          { id: 'all', label: 'All' },
          { id: 'SPARK', label: 'Spark', networkIcon: 'SPARK' },
          { id: 'RGB', label: 'RGB', networkIcon: 'RGB' },
        ]}
        value="all"
        onChange={onChange}
      />
    );

    expect(screen.getByLabelText('All').props.accessibilityState?.selected).toBe(true);
    fireEvent.press(screen.getByLabelText('RGB'));
    expect(onChange).toHaveBeenCalledWith('RGB');
  });
});
