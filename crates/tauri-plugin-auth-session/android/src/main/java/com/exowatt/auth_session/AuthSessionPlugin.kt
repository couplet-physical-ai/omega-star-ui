package com.exowatt.auth_session

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class OpenArgs {
    lateinit var url: String
}

@InvokeArg
class AuthenticateArgs {
    lateinit var url: String
    lateinit var callbackScheme: String
    // iOS only (a private ASWebAuthenticationSession); Custom Tabs have no such mode.
    var ephemeral: Boolean? = null
}

@TauriPlugin
class AuthSessionPlugin(private val activity: Activity) : Plugin(activity) {
    private var pendingInvoke: Invoke? = null
    private var callbackScheme: String? = null

    @Command
    fun authenticate(invoke: Invoke) {
        if (pendingInvoke != null) {
            invoke.reject("authentication session already in progress")
            return
        }

        try {
            val args = invoke.parseArgs(AuthenticateArgs::class.java)
            val authUri = Uri.parse(args.url)
            if (authUri.scheme != "https" && authUri.scheme != "http") {
                invoke.reject("invalid authorization URL")
                return
            }
            val browser = CustomTabsClient.getPackageName(activity, null)
            if (browser == null) {
                invoke.reject("unsupported: no browser supports Custom Tabs")
                return
            }

            pendingInvoke = invoke
            callbackScheme = args.callbackScheme
            val customTab = CustomTabsIntent.Builder().build()
            customTab.intent.setPackage(browser)
            startActivityForResult(invoke, customTab.intent, "authenticationResult")
        } catch (error: Exception) {
            val message = error.message ?: "failed to open Custom Tab"
            if (pendingInvoke == null) {
                invoke.reject(message)
            } else {
                finishWithError(message)
            }
        }
    }

    /** The system browser: the last-resort sign-in comes back through the app's URL scheme. */
    @Command
    fun openExternal(invoke: Invoke) {
        val args = invoke.parseArgs(OpenArgs::class.java)
        val uri = Uri.parse(args.url)
        if (uri.scheme != "https" && uri.scheme != "http") {
            invoke.reject("invalid URL")
            return
        }
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "the browser didn't open")
        }
    }

    @Command
    fun cancel(invoke: Invoke) {
        val pending = pendingInvoke
        pendingInvoke = null
        callbackScheme = null
        pending?.reject("cancelled")

        // Bring the Tauri Activity back above the Custom Tab when Cancel comes from the app UI.
        activity.runOnUiThread {
            val appIntent = Intent(activity, activity.javaClass).apply {
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            activity.startActivity(appIntent)
        }
        invoke.resolve()
    }

    override fun onNewIntent(intent: Intent) {
        if (intent.action != Intent.ACTION_VIEW) return
        val uri: Uri = intent.data ?: return
        val expected = callbackScheme ?: return
        if (!uri.scheme.equals(expected, ignoreCase = true)) return

        val invoke = pendingInvoke ?: return
        pendingInvoke = null
        callbackScheme = null
        val result = JSObject()
        result.put("callbackUrl", uri.toString())
        invoke.resolve(result)
    }

    @ActivityCallback
    fun authenticationResult(invoke: Invoke, result: ActivityResult) {
        // The callback URL is delivered via onNewIntent before the browser tab closes. In that
        // success case pendingInvoke has already been cleared; a remaining invoke means the
        // person closed the Custom Tab without completing sign-in.
        if (pendingInvoke == null) return
        if (pendingInvoke !== invoke) return
        pendingInvoke = null
        callbackScheme = null
        if (result.resultCode == Activity.RESULT_CANCELED) {
            invoke.reject("cancelled")
        } else {
            invoke.reject("authentication session ended without a callback")
        }
    }

    private fun finishWithError(message: String) {
        val invoke = pendingInvoke ?: return
        pendingInvoke = null
        callbackScheme = null
        invoke.reject(message)
    }
}
