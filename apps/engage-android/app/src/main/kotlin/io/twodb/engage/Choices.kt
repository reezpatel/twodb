package io.twodb.engage

import android.content.Context
import androidx.core.content.edit

/** What only this phone knows. */
class Choices(context: Context) {
    private val kept = context.getSharedPreferences("engage", Context.MODE_PRIVATE)
    var often: Boolean get() = kept.getBoolean("often", false); set(v) = kept.edit { putBoolean("often", v) }
    /** For files that were opened or loaded. The app reads it when it starts. */
    var megabytes: Int get() = kept.getInt("megabytes", 1024); set(v) = kept.edit { putInt("megabytes", v) }
    /** The workspace that gets the messages of this phone, and the space in it. */
    var smsHome: String? get() = kept.getString("sms home", null); set(v) = kept.edit { putString("sms home", v) }
    var smsSpace: String? get() = kept.getString("sms space", null); set(v) = kept.edit { putString("sms space", v) }
    /** What was explained and put away. Asked for only once by itself. */
    fun asked(what: String) = kept.getBoolean("asked $what", false)
    fun askedNow(what: String) = kept.edit { putBoolean("asked $what", true) }
    fun askAgain(what: String) = kept.edit { remove("asked $what") }
}
