// Copyright (c) 2026 The Bitcoin developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

import { Navigation, Screen } from '../navigation';
import { sendMessageToBackend, webViewError, webViewLog } from '../common';
import { t } from '../i18n';
import { AppSettings } from '../settings';
import {
    activeAssetDecimals,
    activeAssetDefinition,
    activeAssetTicker,
    activeQuoteCurrency,
    activeTokenId,
    allowFiatForActiveAsset,
    formatActiveAssetAmount,
} from '../active-asset';
import { MarlinPriceFetcher } from '../price';
import { formatPrice } from 'ecash-price';
import { atomsToUnit, MIN_AMOUNT_XEC, unitToAtoms } from '../amount';
import { XEC_ASSET } from '../supported-assets';
import { createBip21Uri } from '../bip21';
import { generateQRCode } from '../qrcode';
import { Wallet } from 'ecash-wallet';
import { ChronikClient } from 'chronik-client';
import { humanId } from '../ids-generator';
import { toHex } from 'ecash-lib';
import cashRegister from '../assets/cash-register.mp3';

// Not really a max, but a safe upper bound limit
const MAX_AMOUNT_XEC = atomsToUnit(
    Number(21_000_000_000_000n),
    XEC_ASSET.decimals,
);

export interface PaymentRequestScreenParams {
    ecashWallet: Wallet;
    navigation: Navigation;
    chronik: ChronikClient;
    appSettings: AppSettings;
    priceFetcher: MarlinPriceFetcher | null;
}

interface ActivePaymentRequest {
    id: string;
    satsAmount: number;
}

interface PaymentRequestCapabilities {
    supportsNfcHce: boolean;
}

export class PaymentRequestScreen {
    private params: PaymentRequestScreenParams;
    private currentActiveAssetPrice: number | null = null;
    private useActiveAssetPrimary: boolean = true;
    private amountDigits: number = XEC_ASSET.decimals;
    private minRequestablePrimary: number = MIN_AMOUNT_XEC;
    private maxRequestablePrimary: number = MIN_AMOUNT_XEC;
    private activePaymentRequest: ActivePaymentRequest | null = null;
    private successAudio: HTMLAudioElement | null = null;
    private ui: {
        backBtn: HTMLButtonElement;
        requestAmountInput: HTMLInputElement;
        tickerLabel: HTMLElement;
        cancelRequestBtn: HTMLButtonElement;
        createRequestBtn: HTMLButtonElement;
        buttonSpan: HTMLElement;
        qrCode: HTMLElement;
        paymentRequestForm: HTMLElement;
        paymentReceivedOkDiv: HTMLElement;
        paymentReceivedAmount: HTMLElement;
        paymentReceivedAmountTicker: HTMLElement;
        paymentRequestNfcReady: HTMLElement;
    };
    private capabilities: PaymentRequestCapabilities = {
        supportsNfcHce: false,
    };

    constructor(params: PaymentRequestScreenParams) {
        this.params = params;
        document.addEventListener('message', (event: MessageEvent) =>
            this.handleAppResponse(event),
        );
        window.addEventListener('message', (event: MessageEvent) =>
            this.handleAppResponse(event),
        );
        sendMessageToBackend('QUERY_NFC_CAPABILITIES', null);

        this.successAudio = new Audio(cashRegister);
        this.successAudio.loop = false;

        this.assertUIElements();
        this.initializeEventListeners();
    }

    handleAppResponse(event: MessageEvent): void {
        try {
            const message = JSON.parse(event.data);
            if (message.type === 'NFC_CAPABILITIES_RESPONSE') {
                this.capabilities = {
                    supportsNfcHce: message.data.supportsNfcHce,
                };
                webViewLog(
                    'support nfc hce: ',
                    this.capabilities.supportsNfcHce,
                );
            }
        } catch (error) {
            webViewError('Error parsing payment request response:', error);
        }
    }

    updateWallet(wallet: Wallet): void {
        this.params.ecashWallet = wallet;
    }

    show(): void {
        this.clearPaymentRequest();
        this.ui.paymentReceivedOkDiv.classList.add('hidden');
        this.ui.paymentRequestForm.classList.remove('hidden');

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

    async onBalanceChange(
        txid: string,
        fromAvailableBalanceAtoms: number,
        toAvailableBalanceAtoms: number,
    ): Promise<void> {
        if (this.activePaymentRequest === null) {
            webViewLog('No active payment request, ignoring balance change');
            return;
        }

        if (fromAvailableBalanceAtoms === toAvailableBalanceAtoms) {
            webViewLog(
                'Balance did not change, ignoring balance change callback',
            );
            return;
        }

        if (
            toAvailableBalanceAtoms - fromAvailableBalanceAtoms !==
            this.activePaymentRequest.satsAmount
        ) {
            webViewLog(
                `Balance change ${toAvailableBalanceAtoms - fromAvailableBalanceAtoms} not matching activePaymentRequest's amount (${this.activePaymentRequest.satsAmount}), ignoring balance change callback`,
            );
            return;
        }

        const tx = await this.params.chronik.tx(txid);
        tx.outputs.forEach(txout => {
            if (
                txout.sats === 0n &&
                txout.outputScript.substring(0, 2) === '6a' &&
                txout.outputScript.toLowerCase().substring(2) ===
                    this.activePaymentRequest.id
            ) {
                this.clearPaymentRequest();
                this.playPaymentSuccessAudio();
                this.ui.paymentReceivedOkDiv.classList.remove('hidden');
                this.ui.paymentRequestForm.classList.add('hidden');
            }
        });
    }

    private playPaymentSuccessAudio(): void {
        if (this.successAudio.currentTime === 0 || this.successAudio.ended) {
            this.successAudio
                .play()
                .catch(error =>
                    webViewError(
                        'Failed to play payment success audio:',
                        error,
                    ),
                );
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

        this.ui.paymentReceivedAmountTicker.textContent =
            this.ui.tickerLabel.textContent;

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
            cancelRequestBtn: document.getElementById(
                'payment-request-cancel',
            ) as HTMLButtonElement,
            createRequestBtn: document.getElementById(
                'payment-request-create',
            ) as HTMLButtonElement,
            buttonSpan: document
                .getElementById('payment-request-create')
                .querySelector('span'),
            qrCode: document.getElementById('payment-request-qr-code'),
            paymentRequestForm: document.getElementById('payment-request-form'),
            paymentReceivedOkDiv: document.getElementById(
                'payment-request-received',
            ),
            paymentReceivedAmount: document.getElementById(
                'payment-received-amount',
            ),
            paymentReceivedAmountTicker: document.getElementById(
                'payment-received-amount-ticker',
            ),
            paymentRequestNfcReady: document.getElementById(
                'payment-request-nfc-ready',
            ),
        };

        if (
            !this.ui.backBtn ||
            !this.ui.requestAmountInput ||
            !this.ui.tickerLabel ||
            !this.ui.cancelRequestBtn ||
            !this.ui.createRequestBtn ||
            !this.ui.qrCode ||
            !this.ui.paymentRequestForm ||
            !this.ui.paymentReceivedOkDiv ||
            !this.ui.paymentReceivedAmount ||
            !this.ui.paymentReceivedAmountTicker ||
            !this.ui.paymentRequestNfcReady ||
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
        this.ui.cancelRequestBtn.removeEventListener(
            'click',
            this.clearPaymentRequest,
        );
        this.ui.requestAmountInput.removeEventListener(
            'input',
            this.handleAmountInput,
        );
        this.ui.createRequestBtn.removeEventListener(
            'click',
            this.handleCreatePaymentRequestBtnPressed,
        );

        // Setup back button listener
        this.ui.backBtn.addEventListener('click', () => {
            this.handleBackButton();
        });

        // Setup cancel send button listener
        this.ui.cancelRequestBtn.addEventListener('click', () => {
            this.clearPaymentRequest();
        });

        // Setup amount input listener
        this.ui.requestAmountInput.addEventListener('input', (e: Event) => {
            this.handleAmountInput(e);
        });

        // Setup create request button listener
        this.ui.createRequestBtn.addEventListener('click', () => {
            this.handleCreatePaymentRequestBtnPressed();
        });
    }

    private handleBackButton(): void {
        sendMessageToBackend('CLEAR_BIP21_URI_NFC', null);
        this.params.navigation.showScreen(Screen.Main);
    }

    private clearPaymentRequest(): void {
        sendMessageToBackend('CLEAR_BIP21_URI_NFC', null);
        this.ui.qrCode.classList.add('hidden');
        this.ui.qrCode.innerHTML = '';
        this.ui.cancelRequestBtn.disabled = true;
        this.activePaymentRequest = null;
        this.ui.paymentRequestNfcReady.classList.add('hidden');
    }

    private handleCreatePaymentRequestBtnPressed(): void {
        const activeAsset = activeAssetDefinition();

        const parsedInputValue = parseFloat(this.ui.requestAmountInput.value);
        // TODO: token fiat price might be outdated if stayed on screen too long, update it regularily ?
        const sats = unitToAtoms(
            parsedInputValue /
                (this.useActiveAssetPrimary ? 1 : this.currentActiveAssetPrice),
            activeAsset.decimals,
        );

        this.ui.paymentReceivedAmount.textContent = parsedInputValue.toFixed(
            this.amountDigits,
        );

        const id = humanId({
            separator: '',
            capitalize: true,
            adjectiveCount: 2,
            addAdverb: true,
        });
        const hexId = toHex(new TextEncoder().encode(id));
        let pushBytesOpCode = (hexId.length / 2).toString(16);
        if (pushBytesOpCode.length == 1) {
            pushBytesOpCode = `0${pushBytesOpCode}`;
        }

        // TODO: The payer will pay network fee, having a way to make the beneficiary
        // estimate it and make the fee invisible to the payer would be better.
        const uri = createBip21Uri(
            this.params.ecashWallet.address,
            activeAsset.ticker,
            sats,
            pushBytesOpCode + hexId,
        );
        webViewLog('Generated uri: ', uri);

        generateQRCode('payment-request-qr-code', uri);
        this.ui.qrCode.classList.remove('hidden');

        this.ui.cancelRequestBtn.disabled = false;

        if (this.capabilities.supportsNfcHce) {
            sendMessageToBackend('SEND_BIP21_URI_VIA_NFC', uri);

            this.ui.paymentRequestNfcReady.classList.remove('hidden');
        }

        this.activePaymentRequest = {
            id: pushBytesOpCode + hexId,
            satsAmount: sats,
        };
    }

    private handleAmountInput(event: Event): void {
        // On price change, clear any existing uri and disable the "cancel send"
        // button to reflect this.
        this.clearPaymentRequest();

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
        if (this.validateAmountField()) {
            this.ui.paymentReceivedAmount.textContent = input.value;
        }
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
            this.ui.createRequestBtn.disabled = true;
            this.ui.buttonSpan.textContent = t('send.enterAmount');
            return false;
        }

        if (amountPrimary < this.minRequestablePrimary) {
            this.ui.requestAmountInput.classList.add('invalid');
            this.ui.cancelRequestBtn.disabled = true;
            this.ui.createRequestBtn.disabled = true;
            this.ui.buttonSpan.textContent = `${t('send.min')}: ${this.formatPrimary(this.minRequestablePrimary)}`;
            return false;
        }

        // Amount is valid
        this.ui.requestAmountInput.classList.add('valid');
        this.ui.createRequestBtn.disabled = false;
        this.ui.buttonSpan.textContent = t(
            this.ui.buttonSpan.getAttribute('data-i18n'),
        );
        return true;
    }
}
