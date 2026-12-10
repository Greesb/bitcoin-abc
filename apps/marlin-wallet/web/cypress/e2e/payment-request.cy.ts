// Copyright (c) 2026 The Bitcoin developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

import {
    selectFirmaAsset,
    visitWithWalletMnemonic,
    waitForMainLoaded,
} from '../fixture/common';
import { runWithChronik, stubCoingeckoXecFiatPrices } from '../fixture/stubs';

/** Matches `cypress/fixture/chronik/qzrfaekxtl75jsgf30evmnzh9esjmx5wzu0vnzdxy2.json`. */
const TEST_MNEMONIC =
    'load quality private purchase cream pony powder stairs edit fashion until earn';

const CHRONIK_STUB = 'qzrfaekxtl75jsgf30evmnzh9esjmx5wzu0vnzdxy2.json';

describe('Payment request', () => {
    beforeEach(() => {
        stubCoingeckoXecFiatPrices();
    });

    /**
     * Open payment request screen via button press.
     */
    function openPaymentRequestScreen(): void {
        cy.get('#payment-request-btn').click();
        cy.get('#payment-request-screen').should('not.have.class', 'hidden');
    }

    describe('Minimum amount and labels based on app settings', () => {
        it('should display minimum XEC amount and label when XEC is primary balance', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                openPaymentRequestScreen();

                cy.get('#payment-request-amount').should('have.value', '5.46');
                cy.get('#payment-request-ticker-label').should(
                    'contain',
                    'XEC',
                );
            });
        });

        it('should display minimum XEC amount in USD and USD label when USD Fiat is primary balance', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    fiatCurrency: 'USD',
                    primaryBalanceType: 'Fiat',
                });
                waitForMainLoaded();
                openPaymentRequestScreen();

                cy.get('#payment-request-amount').should(
                    'have.value',
                    '0.00027301',
                );
                cy.get('#payment-request-ticker-label').should(
                    'contain',
                    'USD',
                );
            });
        });

        it('should display minimum FIRMA amount when XEC is primary balance and FIRMA token is selected', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-amount').should(
                    'have.value',
                    '0.0001',
                );
                cy.get('#payment-request-ticker-label').should(
                    'contain',
                    'FIRMA',
                );
            });
        });
    });

    describe('QRCode visibility', () => {
        it('should not be visible when just opening the payment request page', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-qr-code').should(
                    'have.class',
                    'hidden',
                );
            });
        });

        it('should be visible on "send" button press and hidden on "clear" button press', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-create').click();
                cy.get('#payment-request-qr-code').should(
                    'not.have.class',
                    'hidden',
                );

                cy.get('#payment-request-cancel').click();
                cy.get('#payment-request-qr-code').should(
                    'have.class',
                    'hidden',
                );
            });
        });

        it('should be visible on "send" button press and hidden on amount input being changed', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-create').click();
                cy.get('#payment-request-qr-code').should(
                    'not.have.class',
                    'hidden',
                );

                cy.get('#payment-request-amount').invoke('val', '10');
                cy.get('#payment-request-amount').trigger('input', {
                    force: true,
                });
                cy.get('#payment-request-qr-code').should(
                    'have.class',
                    'hidden',
                );
            });
        });
    });

    describe('Clear button enabled/disabled', () => {
        it('should be disabled when landing on page', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-cancel').should('be.disabled');
            });
        });
        it('should be enabled after clicking the send button and disabled after clicking clear button', () => {
            runWithChronik(CHRONIK_STUB, () => {
                visitWithWalletMnemonic(TEST_MNEMONIC, {
                    primaryBalanceType: 'XEC',
                });
                waitForMainLoaded();
                selectFirmaAsset();
                openPaymentRequestScreen();

                cy.get('#payment-request-create').click();
                cy.get('#payment-request-cancel').should('not.be.disabled');

                cy.get('#payment-request-cancel').click();
                cy.get('#payment-request-cancel').should('be.disabled');
            });
        });
    });

    // TODO: Tests for "payment success" div:
    // - being shown on matching payment received (amount and op_return)
    // - not shown on payment received and active payment requests with:
    //      - same amount but different op_return
    //      - same amount and no op_return
    //      - different amount and same op_return
    //      - different amount and no op_return
});
