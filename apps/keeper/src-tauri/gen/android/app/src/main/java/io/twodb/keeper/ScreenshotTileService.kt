package io.twodb.keeper

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** One user-consented screenshot from Quick Settings; never a background or periodic capture. */
class ScreenshotTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    // This is an action, not a toggle. It must remain clickable without representing
    // an ongoing recording or retaining MediaProjection consent between captures.
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    val intent = Intent(this, CaptureActivity::class.java)
      .setAction(Intent.ACTION_VIEW)
      .setData(Uri.parse("keeper://capture"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    // Android closes the notification shade as part of this handoff. CaptureActivity then
    // obtains MediaProjection consent and the existing native client saves one encrypted pin.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startActivityAndCollapse(
        PendingIntent.getActivity(
          this,
          0,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        ),
      )
    } else {
      @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
      startActivityAndCollapse(intent)
    }
  }
}
