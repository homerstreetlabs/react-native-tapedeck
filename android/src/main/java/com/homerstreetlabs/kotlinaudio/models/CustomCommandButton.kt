package com.homerstreetlabs.kotlinaudio.models

import android.os.Bundle
import androidx.media3.session.CommandButton
import androidx.media3.session.SessionCommand

/**
 * The notification / controller buttons this player publishes as custom
 * session commands. Each one is shown when its [capability] is enabled.
 */
enum class CustomCommandButton(
    val customAction: String,
    val capability: Capability,
    private val displayName: String,
    private val defaultIcon: Int,
    private val slot: Int,
) {
    JUMP_BACKWARD(
        customAction = "JUMP_BACKWARD",
        capability = Capability.JUMP_BACKWARD,
        displayName = "Jump Backward",
        defaultIcon = CommandButton.ICON_SKIP_BACK,
        slot = CommandButton.SLOT_BACK,
    ),
    JUMP_FORWARD(
        customAction = "JUMP_FORWARD",
        capability = Capability.JUMP_FORWARD,
        displayName = "Jump Forward",
        defaultIcon = CommandButton.ICON_SKIP_FORWARD,
        slot = CommandButton.SLOT_FORWARD,
    ),
    PREVIOUS(
        customAction = "PREVIOUS",
        capability = Capability.SKIP_TO_PREVIOUS,
        displayName = "Previous",
        defaultIcon = CommandButton.ICON_PREVIOUS,
        slot = CommandButton.SLOT_BACK,
    ),
    NEXT(
        customAction = "NEXT",
        capability = Capability.SKIP_TO_NEXT,
        displayName = "Next",
        defaultIcon = CommandButton.ICON_NEXT,
        slot = CommandButton.SLOT_FORWARD,
    );

    /** The button with its generic icon (no jump interval shown). */
    val commandButton: CommandButton by lazy { build(defaultIcon) }

    /**
     * The button for the configured jump intervals (seconds). Jump buttons
     * use the numbered skip icon when the interval is 5, 10, 15 or 30
     * seconds and the generic skip icon otherwise; the other buttons are
     * unaffected.
     */
    fun commandButton(forwardIntervalSeconds: Double, backwardIntervalSeconds: Double): CommandButton =
        when (this) {
            JUMP_FORWARD -> build(forwardIcon(forwardIntervalSeconds))
            JUMP_BACKWARD -> build(backwardIcon(backwardIntervalSeconds))
            else -> commandButton
        }

    private fun build(icon: Int): CommandButton =
        CommandButton.Builder(icon)
            .setDisplayName(displayName)
            .setSessionCommand(SessionCommand(customAction, Bundle()))
            // Without a slot, a controller places custom buttons in order,
            // so Next alone lands where Previous belongs.
            .setSlots(slot)
            .build()

    companion object {
        fun forwardIcon(seconds: Double): Int = when (seconds) {
            5.0 -> CommandButton.ICON_SKIP_FORWARD_5
            10.0 -> CommandButton.ICON_SKIP_FORWARD_10
            15.0 -> CommandButton.ICON_SKIP_FORWARD_15
            30.0 -> CommandButton.ICON_SKIP_FORWARD_30
            else -> CommandButton.ICON_SKIP_FORWARD
        }

        fun backwardIcon(seconds: Double): Int = when (seconds) {
            5.0 -> CommandButton.ICON_SKIP_BACK_5
            10.0 -> CommandButton.ICON_SKIP_BACK_10
            15.0 -> CommandButton.ICON_SKIP_BACK_15
            30.0 -> CommandButton.ICON_SKIP_BACK_30
            else -> CommandButton.ICON_SKIP_BACK
        }
    }
}
