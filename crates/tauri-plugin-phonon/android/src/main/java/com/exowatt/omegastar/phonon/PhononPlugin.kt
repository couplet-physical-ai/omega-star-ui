package com.exowatt.omegastar.phonon

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.Locale
import kotlin.math.pow

@InvokeArg
class StartOptions {
    var language: String? = null
    var dictionary: Array<String>? = null
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "record"),
    ],
)
class PhononPlugin(activity: Activity) : Plugin(activity) {
    private val hostActivity = activity
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var recognitionIntent: Intent? = null
    private var listening = false
    private var cancelled = false
    private var stopInvoke: Invoke? = null
    private var segments = mutableListOf<String>()
    private var lastPartial = ""
    private var lastLevelAt = 0L

    private val restartListening = Runnable {
        if (stopInvoke == null && !cancelled) startNextUtterance()
    }
    private val stopFallback = Runnable {
        recognizer?.cancel()
        finishSession()
    }

    @Command
    fun status(invoke: Invoke) {
        val available = SpeechRecognizer.isRecognitionAvailable(hostActivity)
        invoke.resolve(
            JSObject()
                .put("supported", available)
                .put("ready", available)
                .put("prepared", available)
                .put("engine", "android-speech-recognizer")
                .put("preferOffline", true)
                .put("modelSizeBytes", 0)
                .put("downloadedBytes", 0),
        )
    }

    @Command
    fun prepare(invoke: Invoke) {
        val available = SpeechRecognizer.isRecognitionAvailable(hostActivity)
        if (!available) {
            invoke.reject("No Android speech recognition service is available.")
            return
        }
        invoke.resolve(
            JSObject()
                .put("supported", true)
                .put("ready", true)
                .put("prepared", true)
                .put("engine", "android-speech-recognizer")
                .put("preferOffline", true),
        )
    }

    @Command
    fun start(invoke: Invoke) {
        val options = try {
            invoke.parseArgs(StartOptions::class.java)
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Invalid dictation options.")
            return
        }
        if (hostActivity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("record", invoke, "startPermissionCallback")
            return
        }
        beginSession(invoke, options)
    }

    @PermissionCallback
    fun startPermissionCallback(invoke: Invoke) {
        if (hostActivity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            invoke.reject("Microphone permission was not granted.")
            return
        }
        val options = try {
            invoke.parseArgs(StartOptions::class.java)
        } catch (error: Exception) {
            invoke.reject(error.message ?: "Invalid dictation options.")
            return
        }
        beginSession(invoke, options)
    }

    private fun beginSession(invoke: Invoke, options: StartOptions) {
        main.post {
            if (!SpeechRecognizer.isRecognitionAvailable(hostActivity)) {
                invoke.reject("No Android speech recognition service is available.")
                return@post
            }
            try {
                releaseRecognizer()
                cancelled = false
                listening = false
                segments = mutableListOf()
                lastPartial = ""
                stopInvoke = null
                lastLevelAt = 0L

                val speech = SpeechRecognizer.createSpeechRecognizer(hostActivity)
                recognizer = speech
                speech.setRecognitionListener(listener())

                val language = options.language?.takeIf { it.isNotBlank() } ?: Locale.getDefault().toLanguageTag()
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                val dictionary = options.dictionary.orEmpty().map(String::trim).filter(String::isNotEmpty).distinct()
                if (Build.VERSION.SDK_INT >= 33 && dictionary.isNotEmpty()) {
                    intent.putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", ArrayList(dictionary))
                }
                recognitionIntent = intent
                if (!startNextUtterance()) {
                    invoke.reject("Could not start Android speech recognition.")
                    return@post
                }
                invoke.resolve(JSObject().put("started", true).put("preferOffline", true))
            } catch (error: Exception) {
                releaseRecognizer()
                invoke.reject(error.message ?: "Could not start Android speech recognition.")
            }
        }
    }

    private fun listener() = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit

        override fun onRmsChanged(rmsdB: Float) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastLevelAt < 80L) return
            lastLevelAt = now
            val rms = 10.0.pow(rmsdB.toDouble() / 20.0).coerceIn(0.0, 1.0)
            trigger("level", JSObject().put("rms", rms))
        }

        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit

        override fun onError(error: Int) {
            if (cancelled) return
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                listening = false
                if (stopInvoke != null) finishSession() else main.postDelayed(restartListening, 150L)
                return
            }
            val message = "Android speech recognition failed (error $error)."
            trigger("error", JSObject().put("message", message).put("code", error))
            val pending = stopInvoke
            stopInvoke = null
            if (pending != null) pending.reject(message)
            listening = false
            releaseRecognizer()
        }

        override fun onResults(results: Bundle?) {
            if (cancelled) return
            listening = false
            val phrase = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                .ifBlank { lastPartial.trim() }
            if (phrase.isNotEmpty()) segments.add(phrase)
            lastPartial = ""
            if (stopInvoke != null) {
                finishSession()
            } else {
                emitPartial()
                main.removeCallbacks(restartListening)
                main.postDelayed(restartListening, 150L)
            }
        }

        override fun onPartialResults(partialResults: Bundle?) {
            if (cancelled) return
            lastPartial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            emitPartial()
        }

        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    private fun startNextUtterance(): Boolean {
        val speech = recognizer ?: return false
        val intent = recognitionIntent ?: return false
        if (stopInvoke != null || cancelled) return false
        return try {
            speech.startListening(intent)
            listening = true
            true
        } catch (error: Exception) {
            val message = error.message ?: "Could not continue Android speech recognition."
            trigger("error", JSObject().put("message", message))
            listening = false
            releaseRecognizer()
            false
        }
    }

    private fun emitPartial() {
        val text = (segments + listOf(lastPartial.trim()).filter(String::isNotEmpty)).joinToString(" ").trim()
        if (text.isNotEmpty()) trigger("partial", JSObject().put("text", text))
    }

    @Command
    fun stop(invoke: Invoke) {
        main.post {
            if (stopInvoke != null) {
                invoke.reject("Dictation is already stopping.")
                return@post
            }
            stopInvoke = invoke
            main.removeCallbacks(restartListening)
            if (!listening) {
                finishSession()
                return@post
            }
            main.removeCallbacks(stopFallback)
            main.postDelayed(stopFallback, 5_000L)
            try {
                recognizer?.stopListening() ?: finishSession()
            } catch (_: Exception) {
                finishSession()
            }
        }
    }

    private fun finishSession() {
        main.removeCallbacks(restartListening)
        main.removeCallbacks(stopFallback)
        listening = false
        lastPartial = ""
        val text = segments.joinToString(" ").trim()
        trigger("final", JSObject().put("text", text))
        val pending = stopInvoke
        stopInvoke = null
        pending?.resolve(JSObject().put("text", text))
        releaseRecognizer()
    }

    @Command
    fun cancel(invoke: Invoke) {
        main.post {
            cancelled = true
            main.removeCallbacks(restartListening)
            main.removeCallbacks(stopFallback)
            val pending = stopInvoke
            stopInvoke = null
            pending?.reject("Dictation was cancelled.")
            segments.clear()
            lastPartial = ""
            listening = false
            releaseRecognizer()
            invoke.resolve()
        }
    }

    private fun releaseRecognizer() {
        cancelled = true
        main.removeCallbacks(restartListening)
        main.removeCallbacks(stopFallback)
        val old = recognizer
        recognizer = null
        recognitionIntent = null
        listening = false
        try {
            old?.cancel()
        } catch (_: Exception) {
            // Ignore teardown errors; the next session creates a fresh recognizer.
        }
        old?.destroy()
    }
}
