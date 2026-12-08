// Copyright (c) 2026 The Bitcoin developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

import { Wallet } from 'ecash-wallet';
import { ChronikClient } from 'chronik-client';

export class PaymentRequestManager {
    private sentPaymentRequest = false;
    private ecashWallet: Wallet;
    private chronik: ChronikClient;

    constructor(wallet: Wallet, chronik: ChronikClient) {
        this.ecashWallet = wallet;
        this.chronik = chronik;
    }

    updateWallet(wallet: Wallet): void {
        this.ecashWallet = wallet;
    }

    get wallet(): Wallet {
        return this.ecashWallet;
    }

    restartPaymentRequest(): void {
        if (!this.sentPaymentRequest) return;
        // TODO
    }
}
