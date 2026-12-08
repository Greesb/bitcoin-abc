// Copyright (c) 2026 The Bitcoin developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.
//
import { Navigation, Screen } from '../navigation';
import { sendMessageToBackend, webViewError } from '../common';
import { PaymentRequestManager } from '../payment-request';
import { t } from '../i18n';
import { AppSettings } from '../settings';
import {
    activeAssetDecimals,
    activeAssetTicker,
    activeQuoteCurrency,
    activeTokenId,
    allowFiatForActiveAsset,
    formatActiveAssetAmount,
} from '../active-asset';
import { MarlinPriceFetcher } from '../price';
import { formatPrice } from 'ecash-price';
import { atomsToUnit } from '../amount';
import { DEFAULT_DUST_SATS } from 'ecash-lib';
import { XEC_ASSET } from '../supported-assets';
import { createBip21Uri } from '../bip21';

// TODO: Cleanup on code that could be factorized between this screen and send screen

const MIN_AMOUNT_XEC = atomsToUnit(
    Number(DEFAULT_DUST_SATS),
    XEC_ASSET.decimals,
);

const MAX_AMOUNT_XEC = atomsToUnit(
    Number(21_000_000_000_000n),
    XEC_ASSET.decimals,
);

export interface PaymentRequestScreenParams {
    paymentRequest: PaymentRequestManager;
    navigation: Navigation;
    appSettings: AppSettings;
    priceFetcher: MarlinPriceFetcher | null;
}

export class PaymentRequestScreen {
    private params: PaymentRequestScreenParams;
    private currentActiveAssetPrice: number | null = null;
    private useActiveAssetPrimary: boolean = true;
    private amountDigits: number = XEC_ASSET.decimals;
    private minRequestablePrimary: number = MIN_AMOUNT_XEC;
    private maxRequestablePrimary: number = MIN_AMOUNT_XEC;
    private ui: {
        backBtn: HTMLButtonElement;
        requestAmountInput: HTMLInputElement;
        tickerLabel: HTMLElement;
        cancelSendBtn: HTMLButtonElement;
        nfcSendBtn: HTMLButtonElement;
        buttonSpan: HTMLElement;
    };

    // TODO: Real "point of sale" mode:
    // - When link sent, start polling for received transactions in background,
    // but also poll for new nfc taps in case the buyer sends the signed
    // transaction so we can broadcast it.
    // - Need corresponding "2nd tap" button on send screen of app when not being
    // able to broadcast transaction, so we can read the signed transaction and broadcast it.
    // - On received transaction (there's already a websocket connection to chronik
    // taking care of handling message for current loaded address),
    // check that amount and custom id (op return raw) match the one we just sent,
    // to not validate a transaction with the same amount but received from someone else, then:
    //      - If it match, wait for finalized, when finalized, display "transaction success" screen
    //      - The sender might be able to modify the amount, so check the amount as well
    //      - Allow to send receipt ?

    constructor(params: PaymentRequestScreenParams) {
        this.params = params;
        this.assertUIElements();
        this.initializeEventListeners();
    }

    show(): void {
        this.ui.cancelSendBtn.disabled = true;

        if (allowFiatForActiveAsset()) {
            this.params.priceFetcher
                ?.current({
                    source: activeQuoteCurrency(),
                    quote: this.params.appSettings.fiatCurrency,
                })
                .then(result => {
                    this.currentActiveAssetPrice = result;
                    this.currentActiveAssetPriceUpdated();
                });
        } else {
            this.currentActiveAssetPrice = null;
            this.currentActiveAssetPriceUpdated();
        }
    }

    private currentActiveAssetPriceUpdated(): void {
        const tokenId = activeTokenId();
        const decimals = activeAssetDecimals();

        this.useActiveAssetPrimary =
            this.params.appSettings.primaryBalanceType === 'XEC' ||
            this.currentActiveAssetPrice === null;
        this.ui.requestAmountInput.step = this.useActiveAssetPrimary
            ? decimals > 0
                ? `0.${'0'.repeat(Math.max(0, decimals - 1))}1`
                : '1'
            : '0.00000001';
        this.params.navigation.showScreen(Screen.PaymentRequest);
        this.amountDigits = this.useActiveAssetPrimary ? decimals : 8;

        this.minRequestablePrimary =
            Math.ceil(
                this.xecToPrimary(
                    !tokenId ? MIN_AMOUNT_XEC : 1 / Math.pow(10, decimals),
                ) * Math.pow(10, this.amountDigits),
            ) / Math.pow(10, this.amountDigits);

        this.maxRequestablePrimary =
            Math.floor(
                this.xecToPrimary(
                    !tokenId ? MAX_AMOUNT_XEC : 1 / Math.pow(10, decimals),
                ) * Math.pow(10, this.amountDigits),
            ) / Math.pow(10, this.amountDigits);

        this.ui.tickerLabel.textContent = this.useActiveAssetPrimary
            ? activeAssetTicker()
            : this.params.appSettings.fiatCurrency.toString().toUpperCase();

        // Update amount and slider input min and max attributes (in primary currency)
        this.ui.requestAmountInput.min = this.minRequestablePrimary.toFixed(
            this.amountDigits,
        );
        this.ui.requestAmountInput.max = this.maxRequestablePrimary.toFixed(
            this.amountDigits,
        );
        this.ui.requestAmountInput.value = this.minRequestablePrimary.toFixed(
            this.amountDigits,
        );

        this.validateAmountField();
    }

    private assertUIElements(): void {
        this.ui = {
            backBtn: document.getElementById(
                'payment-request-back-btn',
            ) as HTMLButtonElement,
            requestAmountInput: document.getElementById(
                'payment-request-amount',
            ) as HTMLInputElement,
            tickerLabel: document.getElementById(
                'payment-request-ticker-label',
            ),
            cancelSendBtn: document.getElementById(
                'payment-request-cancel-send-nfc',
            ) as HTMLButtonElement,
            nfcSendBtn: document.getElementById(
                'payment-request-confirm-send-nfc',
            ) as HTMLButtonElement,
            buttonSpan: document
                .getElementById('payment-request-confirm-send-nfc')
                .querySelector('span'),
        };

        if (
            !this.ui.backBtn ||
            !this.ui.requestAmountInput ||
            !this.ui.tickerLabel ||
            !this.ui.cancelSendBtn ||
            !this.ui.nfcSendBtn ||
            !this.ui.buttonSpan
        ) {
            webViewError(
                'Missing required UI elements for payment request screen',
            );
            throw new Error(
                'Missing required UI elements for payment request screen',
            );
        }
    }

    private initializeEventListeners(): void {
        // Delete existing event listeners first so we use an up-to-date this
        // and can use the cached values in the event handlers.
        this.ui.backBtn.removeEventListener('click', this.handleBackButton);
        this.ui.cancelSendBtn.removeEventListener(
            'click',
            this.handleCancelSendBtn,
        );
        this.ui.requestAmountInput.removeEventListener(
            'input',
            this.handleAmountInput,
        );
        this.ui.nfcSendBtn.removeEventListener(
            'click',
            this.handleNfcSendButtonPressed,
        );

        // Setup back button listener
        this.ui.backBtn.addEventListener('click', () => {
            this.handleBackButton();
        });

        // Setup cancel send button listener
        this.ui.cancelSendBtn.addEventListener('click', () => {
            this.handleCancelSendBtn();
        });

        // Setup amount input listener
        this.ui.requestAmountInput.addEventListener('input', (e: Event) => {
            this.handleAmountInput(e);
        });

        this.ui.nfcSendBtn.addEventListener('click', () => {
            this.handleNfcSendButtonPressed();
        });
    }

    private handleBackButton(): void {
        sendMessageToBackend('CLEAR_BIP21_URI_NFC', null);
        this.params.navigation.showScreen(Screen.Main);
    }

    private handleCancelSendBtn(): void {
        sendMessageToBackend('CLEAR_BIP21_URI_NFC', null);
        this.ui.cancelSendBtn.disabled = true;
    }

    // TODO: Handle ectest bip21 url for testing only
    private handleNfcSendButtonPressed(): void {
        const sats = Number(
            Math.pow(10, this.amountDigits) *
                parseFloat(this.ui.requestAmountInput.value),
        );

        const uri = createBip21Uri(
            this.params.paymentRequest.wallet.address,
            sats,
        );
        // TODO: Auto clear bip21 uri on nfc tap, and turn off "sending bip21 uri" mode
        // in NfcHceService
        sendMessageToBackend('SEND_BIP21_URI_VIA_NFC', uri);

        this.ui.cancelSendBtn.disabled = false;
        // TODO: Display some specific message saying that nfc data is ready and anyone
        // can tap to read payment url
    }

    // Amount input handling to prevent more than 2 decimals
    private handleAmountInput(event: Event): void {
        // On price change, clear any existing uri and disable the "cancel send"
        // button to reflect this.
        this.handleCancelSendBtn();

        const input = event.target as HTMLInputElement;
        let sanitizedValue = input.value;

        // Allow only numbers and one decimal point
        sanitizedValue = sanitizedValue.replace(/[^0-9.]/g, '');

        // Prevent multiple decimal points
        const parts = sanitizedValue.split('.');
        if (parts.length > 2) {
            sanitizedValue = parts[0] + '.' + parts.slice(1).join('');
        }

        // If there's a decimal point, limit to this.amountDigits decimal places
        if (parts.length === 2 && parts[1].length > this.amountDigits) {
            sanitizedValue =
                parts[0] + '.' + parts[1].substring(0, this.amountDigits);
        }

        // Update the input value if it was sanitized
        if (input.value !== sanitizedValue) {
            input.value = sanitizedValue;
        }

        // Run validation after input is processed
        this.validateAmountField();
    }

    // Helper methods for primary/secondary balance conversion
    private xecToPrimary(xec: number): number {
        return this.useActiveAssetPrimary
            ? xec
            : xec * this.currentActiveAssetPrice;
    }

    private formatPrimary(primary: number): string {
        const cryptoDecimals = activeAssetDecimals();
        return this.useActiveAssetPrimary
            ? formatActiveAssetAmount(primary, {
                  locale: this.params.appSettings.locale,
                  decimals: cryptoDecimals,
              })
            : formatPrice(primary, this.params.appSettings.fiatCurrency, {
                  locale: this.params.appSettings.locale,
              });
    }

    private validateAmountField(): boolean {
        // Input is in primary currency, convert to XEC for validation
        const amountPrimary = parseFloat(this.ui.requestAmountInput.value);

        // Clear previous validation states
        this.ui.requestAmountInput.classList.remove('invalid');
        this.ui.requestAmountInput.classList.remove('valid');

        // Check if amount is valid
        if (isNaN(amountPrimary) || amountPrimary <= 0) {
            this.ui.requestAmountInput.classList.add('invalid');
            this.ui.nfcSendBtn.disabled = true;
            this.ui.buttonSpan.textContent = t('send.enterAmount');
            return false;
        }

        if (amountPrimary < this.minRequestablePrimary) {
            this.ui.requestAmountInput.classList.add('invalid');
            this.ui.cancelSendBtn.disabled = true;
            this.ui.nfcSendBtn.disabled = true;
            this.ui.buttonSpan.textContent = `${t('send.min')}: ${this.formatPrimary(this.minRequestablePrimary)}`;
            return false;
        }

        // Amount is valid
        this.ui.requestAmountInput.classList.add('valid');
        this.ui.nfcSendBtn.disabled = false;
        this.ui.buttonSpan.textContent = t('payment-request.via-nfc');
        return true;
    }
}
