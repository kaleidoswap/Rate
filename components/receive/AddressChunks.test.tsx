import React from 'react';
import { render } from '@testing-library/react-native';
import { AddressGroups, addressOf } from './AddressChunks';

const address = 'bc1pv88tvwp4rve6gfxgq5ujprplyyqsluzahffq24s6vgcga3wmgnfqjdzgju';

const groupsOf = (screen: ReturnType<typeof render>) =>
  screen.UNSAFE_getAllByType(require('react-native').Text).map((t: any) => String(t.props.children));

test('an open address is whole, in rows of four groups of four', () => {
  const screen = render(<AddressGroups value={`bitcoin:${address}?lightning=lnbc1`} />);
  const groups = groupsOf(screen);
  expect(groups.slice(0, 3)).toEqual(['bc1p', 'v88t', 'vwp4']);
  expect(groups.join('')).toBe(address);
  expect(screen.getByLabelText(address)).toBeTruthy();
});

test('a closed address is one line: its start and its end', () => {
  const screen = render(<AddressGroups value={address} collapsed />);
  expect(screen.getByLabelText(address).props.children.join('')).toBe('bc1pv88t…fqjdzgju');
  expect(addressOf('lightning:name@example.com')).toBe('name@example.com');
});
