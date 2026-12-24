package io.mxgi.appkit

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.google.android.gms.tasks.Task
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Who installed the app, and Google Play's in-app updates (flexible flow). When to ask is decided in src/updates.ts. */
class MxgiAppKitModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private var manager: AppUpdateManager? = null
  private val listener = InstallStateUpdatedListener { state ->
    if (state.installStatus() == InstallStatus.DOWNLOADED) sendEvent("onDownloaded")
  }

  /** Created on first use, so copies that do not come from Google Play never talk to it. */
  private fun updates(): AppUpdateManager =
    manager ?: AppUpdateManagerFactory.create(context.applicationContext).also {
      it.registerListener(listener)
      manager = it
    }

  override fun definition() = ModuleDefinition {
    Name("MxgiAppKit")
    Events("onDownloaded")

    AsyncFunction("installed") {
      val info = context.packageManager.getPackageInfo(context.packageName, 0)
      mapOf(
        "id" to context.packageName,
        "version" to (info.versionName ?: ""),
        "build" to versionCode(info).toString(),
        "origin" to (installer() ?: ""),
        "country" to "",
        "tv" to context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK),
      )
    }

    AsyncFunction("checkPlay") { promise: Promise ->
      updates().appUpdateInfo.settle(promise) { info ->
        val state = when {
          info.installStatus() == InstallStatus.DOWNLOADED -> "downloaded"
          info.installStatus() in RUNNING -> "none"
          info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE -> "available"
          else -> "none"
        }
        mapOf("state" to state, "build" to info.availableVersionCode(), "flexible" to info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE))
      }
    }.runOnQueue(Queues.MAIN)

    // Google's dialog: true after a yes or a no, false when Play could not start the update. The download then runs in
    // the background and ends with onDownloaded.
    AsyncFunction("startPlay") { promise: Promise ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      // An AppUpdateInfo starts one flow only, so this asks for a fresh one.
      updates().appUpdateInfo
        .onSuccessTask { info -> updates().startUpdateFlow(info, activity, AppUpdateOptions.defaultOptions(AppUpdateType.FLEXIBLE)) }
        .settle(promise) { result -> result == Activity.RESULT_OK || result == Activity.RESULT_CANCELED }
    }.runOnQueue(Queues.MAIN)

    // Installs the downloaded update, which restarts the app.
    AsyncFunction("completePlay") { promise: Promise ->
      updates().completeUpdate().settle(promise) { null }
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      manager?.unregisterListener(listener)
      manager = null
    }
  }

  @Suppress("DEPRECATION")
  private fun versionCode(info: android.content.pm.PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun installer(): String? = runCatching {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
    } else {
      context.packageManager.getInstallerPackageName(context.packageName)
    }
  }.getOrNull()

  private fun <T> Task<T>.settle(promise: Promise, answer: (T) -> Any?) {
    addOnSuccessListener { promise.resolve(answer(it)) }
    addOnFailureListener { promise.reject(PlayUpdateException(it)) }
    addOnCanceledListener { promise.reject(PlayUpdateException(null)) }
  }

  private companion object {
    val RUNNING = setOf(InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING)
  }
}

private class PlayUpdateException(cause: Throwable?) : CodedException("ERR_PLAY_UPDATE", cause?.message ?: "Cancelled", cause)
