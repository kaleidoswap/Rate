import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { RecentActivityWidget } from './RecentActivityWidget';
import type { ActivityItem } from '../services/ActivityService';

const mockItems: ActivityItem[] = [
    {
        id: 'rgb-waiting',
        type: 'receive',
        source: 'transfer',
        asset: 'rgb:asset',
        assetTicker: 'USDT',
        assetPrecision: 0,
        amount: '12',
        status: 'pending',
        txid: '',
        layer: 'RGB-L1',
        rgbTransfer: { status: 'waiting-counterparty', direction: 'incoming' },
    },
    {
        id: 'rgb-settled',
        type: 'receive',
        source: 'transfer',
        asset: 'rgb:asset',
        assetTicker: 'USDT',
        assetPrecision: 0,
        amount: '34',
        status: 'confirmed',
        txid: 'settled',
        layer: 'RGB-L1',
    },
];

let mockFeed: any;

jest.mock('../store/hooks', () => ({
    useAppSelector: (select: (state: object) => unknown) => select({
        wallet: { activeWallet: { id: 1 } },
        swap: { swapHistory: [] },
        assets: { rgbAssets: [] },
    }),
}));
jest.mock('../hooks/useFiatRates', () => ({ useFiatRates: () => ({}) }));
jest.mock('../hooks/useActivityFeed', () => ({ useActivityFeed: () => mockFeed ?? { items: mockItems, updating: false, refresh: jest.fn() } }));
jest.mock('../services/kaleidoPay/activity', () => ({ PAYMENT_ATTEMPT_KIND: 'payment-attempt' }));
jest.mock('./ActivityDetailSheet', () => ({ ActivityDetailSheet: () => null }));

it('fills recent activity with completed items when pending RGB payments are hidden', () => {
    const screen = render(<RecentActivityWidget limit={1} />);
    expect(screen.getByLabelText(/34 USDT.*Completed/)).toBeTruthy();
    expect(screen.queryByLabelText(/12 USDT/)).toBeNull();
});

it('keeps an in-progress RGB payment accessible from that asset’s history', () => {
    const screen = render(<RecentActivityWidget assetId="rgb:asset" />);
    expect(screen.getByLabelText(/12 USDT.*Waiting for sender/)).toBeTruthy();
});

test('a swap shows in the history of the asset it paid with', () => {
    mockItems.push({
        id: 'maker-swap-1', type: 'swap', source: 'swap', asset: 'USDT', assetName: '59,295 sats → 27.5 USDT', assetTicker: 'USDT', assetPrecision: 0, amount: '27.5', status: 'confirmed', txid: 't', layer: 'Swap',
        swap: { pay: { ticker: 'BTC', network: 'Arkade', text: '59,295 sats' }, receive: { ticker: 'USDT', network: 'RGB', text: '27.5 USDT' }, label: 'Completed', txids: [] },
    });
    const screen = render(<RecentActivityWidget assetId="BTC" assetTicker="BTC" />);
    expect(screen.getByText('−59,295 sats')).toBeTruthy();
    expect(screen.getByText('+27.5 USDT')).toBeTruthy();
    mockItems.pop();
});

describe('a wallet without payments', () => {
    afterEach(() => { mockFeed = undefined; });
    const empty = { items: [], updating: false, result: { failedSources: 0 }, refresh: jest.fn() };

    it('asks for the first payment only when nothing was ever held', () => {
        mockFeed = empty;
        const onReceiveFirst = jest.fn();
        const screen = render(<RecentActivityWidget onReceiveFirst={onReceiveFirst} />);
        expect(screen.getByText('Receive your first payment')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Receive'));
        expect(onReceiveFirst).toHaveBeenCalled();
        screen.rerender(<RecentActivityWidget />);
        expect(screen.getByText('No payments yet')).toBeTruthy();
        expect(screen.queryByLabelText('Receive')).toBeNull();
    });

    it('does not call it the first while an account did not answer', () => {
        mockFeed = { ...empty, result: { failedSources: 1 } };
        expect(render(<RecentActivityWidget onReceiveFirst={jest.fn()} />).queryByText('Receive your first payment')).toBeNull();
    });

    it('skips the placeholder rows for a wallet known to be empty', () => {
        mockFeed = { ...empty, updating: true, result: null };
        const screen = render(<RecentActivityWidget onReceiveFirst={jest.fn()} />);
        expect(screen.queryByText('Receive your first payment')).toBeNull();
        screen.rerender(<RecentActivityWidget onReceiveFirst={jest.fn()} expectEmpty />);
        expect(screen.getByText('Receive your first payment')).toBeTruthy();
    });
});
