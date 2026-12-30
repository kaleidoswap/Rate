import * as btc from '@scure/btc-signer';
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { btcNetworkOf, buildReverseClaim, buildSubmarineRefund, makerSwapTree, TEST_NETWORK } from './makerV2Settle';

// A real answer of the KaleidoSwap maker on Mutinynet to a reverse swap request made with these
// public test values (nothing of value was ever sent to it).
const REAL = {
  ourPrivateKey: '11'.repeat(32),
  ourPublicKey: '034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa',
  preimage: 'a88ec72920447640529f33f131eb418fe3e9fd5ce5f0020eeece1ff0772ead91',
  paymentHash: 'a4174d3f2e94fdefe70f64929c0eabafa99ebee03743c93728be35547d427bba',
  makerPublicKey: '030907e173965555286d6aa1e0ee8fcd1300a337fc50b4638034a706739dc395d9',
  lockupAddress: 'tb1pjer3l87r4j7n2s9mqk9hyfm2dkk76ngmw5k8xwu237ngsvhkf72q5szdgu',
  timeoutBlockHeight: 3718179,
  claimLeaf: '82012088a91497d567492bbb9a7c662ab0a13452641f7c1b707788204f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aaac',
  refundLeaf: '200907e173965555286d6aa1e0ee8fcd1300a337fc50b4638034a706739dc395d9ad0323bc38b1',
};
const reverseTree = () => makerSwapTree({ kind: 'reverse', makerPublicKey: REAL.makerPublicKey, ourPublicKey: REAL.ourPublicKey, paymentHash: REAL.paymentHash, timeoutBlockHeight: REAL.timeoutBlockHeight, network: TEST_NETWORK });
const DESTINATION = 'tb1pne6asdh0ur7emwtk0zyj60nadtk6ghnctxmdqf2zdzlja85j3j7qwed8wm';
const lockup = { txid: 'aa'.repeat(32), vout: 1, amountSat: 9_260 };
const witnessOf = (hex: string) => btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, allowUnknownInputs: true });

test('the lockup derived from a swap\'s keys, hash and timeout is the one the real maker returned', () => {
  const tree = reverseTree();
  expect(tree.address).toBe(REAL.lockupAddress);
  expect(bytesToHex(tree.claimScript)).toBe(REAL.claimLeaf);
  expect(bytesToHex(tree.refundScript)).toBe(REAL.refundLeaf);
});

test('any other key, hash or timeout is another address', () => {
  const base = { kind: 'reverse' as const, makerPublicKey: REAL.makerPublicKey, ourPublicKey: REAL.ourPublicKey, paymentHash: REAL.paymentHash, timeoutBlockHeight: REAL.timeoutBlockHeight, network: TEST_NETWORK };
  for (const other of [
    { ...base, timeoutBlockHeight: REAL.timeoutBlockHeight + 1 },
    { ...base, paymentHash: 'ff'.repeat(32) },
    { ...base, makerPublicKey: REAL.ourPublicKey, ourPublicKey: REAL.makerPublicKey },
    { ...base, kind: 'submarine' as const },
  ]) expect(makerSwapTree(other).address).not.toBe(REAL.lockupAddress);
  expect(makerSwapTree({ ...base, network: btcNetworkOf('mainnet') }).address).toMatch(/^bc1p/);
  expect(() => makerSwapTree({ ...base, timeoutBlockHeight: 0 })).toThrow('invalid timeout');
});

test('a claim spends the lockup through the claim leaf with the signature, the preimage, the script and its proof', () => {
  const tree = reverseTree();
  const claim = buildReverseClaim({ tree, lockup, privateKey: REAL.ourPrivateKey, preimage: REAL.preimage, destination: DESTINATION, feeSat: 300, network: TEST_NETWORK });
  expect(claim.outputSat).toBe(8_960);
  const tx = witnessOf(claim.hex);
  expect(tx.id).toBe(claim.txid);
  expect(tx.inputsLength).toBe(1);
  expect(tx.outputsLength).toBe(1);
  expect(Number(tx.getOutput(0).amount)).toBe(8_960);
  const input = tx.getInput(0);
  expect(bytesToHex(input.txid!)).toBe(lockup.txid);
  expect(input.index).toBe(1);
  const [signature, preimage, script, control] = input.finalScriptWitness!;
  expect(signature).toHaveLength(64);
  expect(bytesToHex(preimage)).toBe(REAL.preimage);
  expect(bytesToHex(sha256(preimage))).toBe(REAL.paymentHash);
  expect(bytesToHex(script)).toBe(REAL.claimLeaf);
  expect(control).toHaveLength(65); // leaf version and parity, the key path's key, the other leaf's hash
  expect(input.finalScriptWitness).toHaveLength(4);
});

test('a claim is refused with the wrong preimage, another wallet\'s key, or nothing left after the fee', () => {
  const tree = reverseTree();
  const base = { tree, lockup, privateKey: REAL.ourPrivateKey, preimage: REAL.preimage, destination: DESTINATION, feeSat: 300, network: TEST_NETWORK };
  expect(() => buildReverseClaim({ ...base, preimage: 'ab'.repeat(32) })).toThrow('does not open this swap');
  expect(() => buildReverseClaim({ ...base, privateKey: '22'.repeat(32) })).toThrow('does not hold the key');
  expect(() => buildReverseClaim({ ...base, feeSat: 9_000 })).toThrow('too small');
  expect(() => buildReverseClaim({ ...base, feeSat: 0 })).toThrow('fee is not valid');
});

test('a refund spends the lockup through the refund leaf and is only valid from the timeout block', () => {
  const refundKey = '33'.repeat(32);
  const tree = makerSwapTree({
    kind: 'submarine', makerPublicKey: REAL.makerPublicKey, ourPublicKey: bytesToHex(secp256k1.getPublicKey(hexToBytes(refundKey), true)),
    paymentHash: REAL.paymentHash, timeoutBlockHeight: 3_718_000, network: TEST_NETWORK,
  });
  const refund = buildSubmarineRefund({ tree, lockup, privateKey: refundKey, timeoutBlockHeight: 3_718_000, destination: DESTINATION, feeSat: 250, network: TEST_NETWORK });
  const tx = witnessOf(refund.hex);
  expect(tx.lockTime).toBe(3_718_000);
  expect(tx.getInput(0).sequence).toBeLessThan(0xffffffff); // or the lock time would be ignored
  expect(tx.getInput(0).finalScriptWitness).toHaveLength(3);
  expect(bytesToHex(tx.getInput(0).finalScriptWitness![1])).toBe(bytesToHex(tree.refundScript));
  // The maker's key cannot take the refund path.
  expect(() => buildSubmarineRefund({ tree, lockup, privateKey: '44'.repeat(32), timeoutBlockHeight: 3_718_000, destination: DESTINATION, feeSat: 250, network: TEST_NETWORK })).toThrow('does not hold the key');
});
