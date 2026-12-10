// Copyright (c) 2025 The Bitcoin developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

package com.marlinwallet.app;

import android.util.Log;
import android.content.pm.PackageManager;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;

import java.util.Arrays;

/**
 * React Native module to query system features
 */
public class SystemFeaturesModule extends ReactContextBaseJavaModule {
    private static final String TAG = "SystemFeaturesModule";
    private static PackageManager packageManager = null;

    public SystemFeaturesModule(ReactApplicationContext reactContext) {
        super(reactContext);
        packageManager = reactContext.getPackageManager();
    }

    public String getName() {
        return "SystemFeaturesModule";
    }

    /**
     * Called by React Native to query for the existence of a system feature.
     */
    @ReactMethod
    public void hasNfcHceSystemFeature(final Promise promise) {
        promise.resolve(packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION));
    }

    /**
     * Called by React Native to query for available system features.
     */
    @ReactMethod
    public void getAvailableSystemFeatures(final Promise promise) {
        WritableArray promiseArray = Arguments.createArray();
        Arrays.stream(packageManager.getSystemAvailableFeatures())
            .forEach(feature -> promiseArray.pushString(feature.name));
        promise.resolve(promiseArray);
    }
}
