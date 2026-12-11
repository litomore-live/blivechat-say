import AudioToolbox
import AVFoundation
import CoreAudio
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func device(for selection: String) -> AudioDeviceID? {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr, size > 0 else { return nil }
    var devices = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    let status = devices.withUnsafeMutableBytes {
        AudioObjectGetPropertyData(system, &address, 0, nil, &size, $0.baseAddress!)
    }
    guard status == noErr else { return nil }

    func stringProperty(_ device: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String? {
        var property = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        var value: CFString = "" as CFString
        var bytes = UInt32(MemoryLayout<CFString>.size)
        guard AudioObjectGetPropertyData(device, &property, 0, nil, &bytes, &value) == noErr else { return nil }
        return value as String
    }

    return devices.first { device in
        var property = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreams,
            mScope: kAudioDevicePropertyScopeOutput, mElement: kAudioObjectPropertyElementMain)
        var bytes: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &property, 0, nil, &bytes) == noErr, bytes > 0 else { return false }
        return selection == String(device)
            || selection == stringProperty(device, kAudioDevicePropertyDeviceUID)
            || stringProperty(device, kAudioObjectPropertyName)?.hasPrefix(selection) == true
    }
}

func play(_ url: URL, on device: AudioDeviceID, gain: Float) throws {
    let audio = try AVAudioFile(forReading: url)
    let engine = AVAudioEngine()
    guard let unit = engine.outputNode.audioUnit else { fail("Audio output is unavailable") }
    var output = device
    let status = AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global,
        0, &output, UInt32(MemoryLayout<AudioDeviceID>.size))
    guard status == noErr else { fail("Could not select the audio output device (\(status))") }

    let player = AVAudioPlayerNode()
    let equalizer = AVAudioUnitEQ(numberOfBands: 1)
    equalizer.bands[0].bypass = true
    equalizer.globalGain = max(-96, 20 * log10(gain))
    engine.attach(player)
    engine.attach(equalizer)
    engine.connect(player, to: equalizer, format: audio.processingFormat)
    engine.connect(equalizer, to: engine.mainMixerNode, format: audio.processingFormat)

    let completed = DispatchSemaphore(value: 0)
    player.scheduleFile(audio, at: nil, completionCallbackType: .dataPlayedBack) { _ in
        completed.signal()
    }
    try engine.start()
    defer { engine.stop() }
    player.play()
    let duration = Double(audio.length) / audio.processingFormat.sampleRate
    guard completed.wait(timeout: .now() + duration + 10) == .success else { fail("Audio playback did not complete") }
}

let args = CommandLine.arguments
guard args.count == 4, let gain = Float(args[3]), gain.isFinite, gain > 0 else {
    fail("Expected audio file, output device and positive playback gain")
}
guard let output = device(for: args[2]) else { fail("Audio device not found: \(args[2])") }
do {
    try play(URL(fileURLWithPath: args[1]), on: output, gain: gain)
} catch {
    fail(error.localizedDescription)
}
