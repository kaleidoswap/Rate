import React from 'react';
import { render } from '@testing-library/react-native';
import { AddressGroups, addressOf } from './AddressChunks';

const address = 'bc1pv88tvwp4rve6gfxgq5ujprplyyqsluzahffq24s6vgcga3wmgnfqjdzgju';

test('an address is shown whole, in groups of four', () => {
  const screen = render(<AddressGroups value={`bitcoin:${address}?lightning=lnbc1`} />);
  const groups = screen.UNSAFE_getAllByType(require('react-native').Text).slice(1).map((t: any) => [t.props.children].flat().join('').trim());
  expect(groups.slice(0, 3)).toEqual(['bc1p', 'v88t', 'vwp4']);
  expect(groups.join('')).toBe(address);
  expect(screen.getByLabelText(address)).toBeTruthy();
});

test('a long invoice keeps its first and last groups', () => {
  const invoice = `lnbc${'a1b2'.repeat(60)}`;
  const screen = render(<AddressGroups value={invoice} />);
  const groups = screen.UNSAFE_getAllByType(require('react-native').Text).slice(1).map((t: any) => [t.props.children].flat().join('').trim());
  expect(groups).toHaveLength(13);
  expect(groups[6]).toBe('…');
  expect(addressOf('lightning:name@example.com')).toBe('name@example.com');
});
