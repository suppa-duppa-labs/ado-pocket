import { expect, test } from 'bun:test';
import { prInAddress } from '../server/ado/address';
import { inOrganization } from '../shared/address';

const path = 'Shop/_apis/git/repositories/1/pullRequests/2/attachments/a%20b.png?fileName=c';
const address = (url: string, base: string) => inOrganization(url, base)?.href ?? null;

test('an address in the organization is found however it is written', () => {
  const base = 'https://dev.azure.com/acme';
  for (const written of [
    'dev.azure.com/acme',
    'dev.azure.com/Acme',
    'acme.visualstudio.com',
    'ACME.visualstudio.com/DefaultCollection',
  ])
    expect(address(`https://${written}/${path}`, base)).toBe(`${base}/${path}`);
  const former = 'https://acme.visualstudio.com';
  expect(address(`https://dev.azure.com/acme/${path}`, former)).toBe(`${former}/${path}`);
  expect(address(`${former}/${path}`, former)).toBe(`${former}/${path}`);
});

test('an address anywhere else is refused', () => {
  for (const other of [
    'https://dev.azure.com/acme2/x',
    'https://dev.azure.com/other/x',
    'https://dev.azure.com/acme/../other/x',
    'https://other.visualstudio.com/acme/x',
    'https://dev.azure.com.evil.example/acme/x',
    'https://acme.visualstudio.com.evil.example/x',
    'http://dev.azure.com/acme/x',
    'https://dev.azure.com/acme',
  ])
    expect(address(other, 'https://dev.azure.com/acme')).toBeNull();
});

test('the address of a pull request says its number, however the organization is written', () => {
  const base = 'https://dev.azure.com/acme';
  for (const written of [
    'dev.azure.com/acme/Shop/_git/app/pullrequest/12',
    'dev.azure.com/acme/_git/Shop/pullRequest/12?_a=files',
    'someone@dev.azure.com/acme/Shop%20One/_git/app/pullrequest/12/',
    'acme.visualstudio.com/DefaultCollection/Shop/_git/app/pullrequest/12#123',
  ])
    expect(prInAddress(`https://${written}`, base)).toBe(12);
  for (const other of [
    'https://dev.azure.com/other/Shop/_git/app/pullrequest/12',
    'https://dev.azure.com/acme/Shop/_git/app/pullrequests?_a=mine',
    'https://dev.azure.com/acme/Shop/_build/results?buildId=12',
    'https://',
  ])
    expect(prInAddress(other, base)).toBeNull();
});
