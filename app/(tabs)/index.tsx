import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { Colors } from "@/constants/theme";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";

type RecordingStatus = "idle" | "recording" | "processing" | "completed";

export default function RecordingScreen() {
  const colorScheme = useColorScheme();
  const [recordingStatus, setRecordingStatus] =
    useState<RecordingStatus>("idle");
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [transcription, setTranscription] = useState<string>("");
  const [utterances, setUtterances] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  // Get API key from environment - Expo requires EXPO_PUBLIC_ prefix
  const deepgramApiKey =
    process.env.EXPO_PUBLIC_DEEPGRAM_API_KEY || "your_deepgram_api_key_here";

  // Create recorder with custom options for better compatibility with Deepgram
  const recorder = useAudioRecorder({
    extension: ".m4a",
    sampleRate: 44100,
    numberOfChannels: 2, // Stereo recording helps with speaker separation
    bitRate: 192000, // Higher bitrate for better quality
    android: {
      outputFormat: "mpeg4",
      audioEncoder: "aac",
    },
    ios: {
      outputFormat: IOSOutputFormat.MPEG4AAC,
      audioQuality: AudioQuality.MAX,
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
    web: {
      mimeType: "audio/webm",
      bitsPerSecond: 192000,
    },
  });

  // Get recording state
  const recorderState = useAudioRecorderState(recorder, 500);

  useEffect(() => {
    // Request audio permissions on mount
    (async () => {
      try {
        await requestRecordingPermissionsAsync();
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
      } catch (err) {
        console.error("Failed to set up audio", err);
        setError("Failed to set up audio recording. Please check permissions.");
      }
    })();

    return () => {
      // Cleanup interval on unmount
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  // Update recording duration from recorder state
  useEffect(() => {
    if (recorderState.isRecording) {
      const durationSeconds = Math.floor(recorderState.durationMillis / 1000);
      setRecordingDuration(durationSeconds);
    }
  }, [recorderState.durationMillis, recorderState.isRecording]);

  // Sync recording status with recorder state
  useEffect(() => {
    if (recorderState.isRecording && recordingStatus !== "recording") {
      setRecordingStatus("recording");
    } else if (!recorderState.isRecording && recordingStatus === "recording") {
      // Recording stopped, but don't change status yet - wait for stopRecording to handle it
    }
  }, [recorderState.isRecording]);

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs
      .toString()
      .padStart(2, "0")}`;
  };

  const startRecording = async () => {
    try {
      setError(null);
      setTranscription("");
      setRecordingDuration(0);

      // Prepare and start recording
      await recorder.prepareToRecordAsync();
      recorder.record();

      setRecordingStatus("recording");

      // Start timer
      intervalRef.current = setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error("Failed to start recording", err);
      setError("Failed to start recording. Please try again.");
      setRecordingStatus("idle");
    }
  };

  const stopRecording = async () => {
    try {
      // Clear timer
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }

      setRecordingStatus("processing");

      // Stop recording
      await recorder.stop();
      const uri = recorder.uri;

      if (!uri) {
        throw new Error("Recording URI not available");
      }

      // Transcribe with Deepgram
      await transcribeAudio(uri);

      setRecordingStatus("completed");
    } catch (err) {
      console.error("Failed to stop recording", err);
      setError("Failed to stop recording. Please try again.");
      setRecordingStatus("idle");
    }
  };

  const transcribeAudio = async (audioUri: string) => {
    try {
      setError(null);

      // Create FormData for the audio file
      const formData = new FormData();
      const fileExtension = audioUri.split(".").pop() || "m4a";

      // Handle different platforms appropriately
      if (Platform.OS === "web") {
        // For web, use blob
        const response = await fetch(audioUri);
        const blob = await response.blob();
        formData.append("file", blob, `recording.${fileExtension}`);
      } else {
        // For native platforms (Android/iOS)
        // React Native FormData format
        // Try different MIME types - audio/m4a or audio/x-m4a
        const mimeType = "audio/x-m4a";

        const fileData: any = {
          uri: audioUri,
          type: mimeType,
          name: `recording.${fileExtension}`,
        };

        console.log("Uploading audio file:", audioUri);
        console.log("Platform:", Platform.OS);
        console.log("File data for upload:", fileData);
        formData.append("file", fileData);
      }

      // Call Deepgram API with Nova-3 model
      // diarize=true enables speaker diarization to detect who is speaking
      // utterances=true provides speaker labels in the response
      // Note: Don't set Content-Type header - fetch will set it automatically with boundary
      const apiUrl =
        "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&paragraphs=true&utterances=true&diarize=true&language=multi";

      console.log("API URL:", apiUrl);

      // Use fetch for all platforms
      // Note: Don't set Content-Type header - fetch will set it automatically with boundary
      const apiResponse = await fetch(apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Token ${deepgramApiKey}`,
          // Don't set Content-Type - let fetch set it with boundary
        },
        body: formData,
      });

      if (!apiResponse.ok) {
        const errorText = await apiResponse.text();
        console.error("Deepgram API error response:", errorText);
        let errorData;
        try {
          errorData = JSON.parse(errorText);
          console.error("Parsed error data:", errorData);
        } catch {
          errorData = { message: errorText || apiResponse.statusText };
        }
        throw new Error(
          `Deepgram API error: ${apiResponse.status} - ${
            errorData.message || errorData.error || apiResponse.statusText
          }`
        );
      }

      const result = await apiResponse.json();
      console.log("Deepgram result:", JSON.stringify(result, null, 2));

      // Debug: Check if diarization data is present
      if (result?.results?.utterances) {
        console.log("Utterances found:", result.results.utterances.length);
        console.log(
          "First utterance structure:",
          JSON.stringify(result.results.utterances[0], null, 2)
        );
        if (result.results.utterances[0]?.words) {
          console.log(
            "First word structure:",
            JSON.stringify(result.results.utterances[0].words[0], null, 2)
          );
        }
      }

      // Process transcription with speaker labels
      // Utterances are at result.results.utterances (top level, not in alternative)
      if (result?.results?.utterances && result.results.utterances.length > 0) {
        // Extract speaker info from utterances or words
        // Deepgram may put speaker info in utterance.speaker or in words[].speaker
        const utterancesWithSpeakers = result.results.utterances.map(
          (utterance: any) => {
            // Check if speaker is in utterance directly
            if (utterance.speaker !== undefined) {
              return {
                ...utterance,
                speaker: utterance.speaker,
                speaker_confidence:
                  utterance.words?.[0]?.speaker_confidence ??
                  utterance.speaker_confidence ??
                  0,
              };
            }

            // Check if speaker is in words array
            const speakersInWords = utterance.words
              ?.map((w: any) => w.speaker)
              .filter((s: any) => s !== undefined);

            if (speakersInWords && speakersInWords.length > 0) {
              // Use the most common speaker in the utterance
              const speakerCounts: { [key: number]: number } = {};
              speakersInWords.forEach((s: number) => {
                speakerCounts[s] = (speakerCounts[s] || 0) + 1;
              });
              const mostCommonSpeaker = Object.keys(speakerCounts).reduce(
                (a, b) =>
                  speakerCounts[Number(a)] > speakerCounts[Number(b)] ? a : b
              );

              const speakerConfidences = utterance.words
                ?.map((w: any) => w.speaker_confidence)
                .filter((c: any) => c !== undefined);
              const avgConfidence =
                speakerConfidences && speakerConfidences.length > 0
                  ? speakerConfidences.reduce(
                      (a: number, b: number) => a + b,
                      0
                    ) / speakerConfidences.length
                  : 0;

              return {
                ...utterance,
                speaker: Number(mostCommonSpeaker),
                speaker_confidence: avgConfidence,
              };
            }

            // No speaker info found
            return {
              ...utterance,
              speaker: undefined,
              speaker_confidence: 0,
            };
          }
        );

        // Store utterances for display
        setUtterances(utterancesWithSpeakers);

        let formattedTranscript = "";

        // Count unique speakers
        const uniqueSpeakers = new Set(
          utterancesWithSpeakers
            .map((u: any) => u.speaker)
            .filter((s: any) => s !== undefined)
        );
        const speakerCount = uniqueSpeakers.size;

        utterancesWithSpeakers.forEach((utterance: any) => {
          const speaker =
            utterance.speaker !== undefined
              ? `Speaker ${utterance.speaker + 1}`
              : "Unknown";
          const confidencePercent = Math.round(
            (utterance.speaker_confidence || 0) * 100
          );
          formattedTranscript += `[${speaker} (${confidencePercent}%)]: ${utterance.transcript}\n\n`;
        });

        // Add note if no speakers detected
        if (speakerCount === 0) {
          formattedTranscript += `\n\n⚠️ Warning: No speaker information detected. Diarization may not be working. Check:\n- API parameters (diarize=true)\n- Audio quality\n- Recording length (needs to be longer for better diarization)`;
        } else if (speakerCount === 1 && formattedTranscript.length > 0) {
          formattedTranscript += `\n\n⚠️ Note: Only 1 speaker detected. If multiple people were speaking, try:\n- Ensuring clear audio quality\n- Having distinct pauses between speakers\n- Using different voices\n- Recording longer conversations (30+ seconds)`;
        }

        setTranscription(formattedTranscript.trim());
      }
      // Check for paragraphs with speaker information (alternative structure)
      else if (
        result?.results?.channels?.[0]?.alternatives?.[0]?.paragraphs
          ?.paragraphs &&
        result.results.channels[0].alternatives[0].paragraphs.paragraphs
          .length > 0
      ) {
        // Convert paragraphs to utterance-like format for display
        const paragraphUtterances =
          result.results.channels[0].alternatives[0].paragraphs.paragraphs.map(
            (paragraph: any) => ({
              speaker: paragraph.speaker,
              transcript: paragraph.sentences.map((s: any) => s.text).join(" "),
              speaker_confidence: 0.5, // Default confidence for paragraphs
            })
          );
        setUtterances(paragraphUtterances);

        let formattedTranscript = "";
        paragraphUtterances.forEach((utterance: any) => {
          const speaker =
            utterance.speaker !== undefined
              ? `Speaker ${utterance.speaker + 1}`
              : "Unknown";
          formattedTranscript += `[${speaker}]: ${utterance.transcript}\n\n`;
        });

        setTranscription(formattedTranscript.trim());
      }
      // Fallback to simple transcript if no speaker info
      else if (result?.results?.channels?.[0]?.alternatives?.[0]?.transcript) {
        setUtterances([]);
        setTranscription(result.results.channels[0].alternatives[0].transcript);
      } else {
        setUtterances([]);
        setTranscription("No transcription available.");
      }
    } catch (err: any) {
      console.error("Transcription error", err);

      // Handle specific error types
      let errorMessage = "Transcription failed: ";
      if (err.message === "Network request failed") {
        errorMessage +=
          "Network error. Please check your internet connection and try again.";
      } else if (err.message?.includes("Failed to fetch")) {
        errorMessage +=
          "Failed to connect to Deepgram API. Please check your internet connection.";
      } else {
        errorMessage += err.message || "Unknown error";
      }

      setError(errorMessage);
      setTranscription("");
      setUtterances([]);
    }
  };

  const resetRecording = () => {
    setRecordingStatus("idle");
    setRecordingDuration(0);
    setTranscription("");
    setUtterances([]);
    setError(null);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const isRecording = recordingStatus === "recording";
  const isProcessing = recordingStatus === "processing";
  const hasTranscription = transcription.length > 0;

  return (
    <ThemedView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <ThemedText type="title" style={styles.title}>
            Therapy Session Recorder
          </ThemedText>
          <ThemedText style={styles.subtitle}>
            Record therapist and client conversations
          </ThemedText>
        </View>

        {/* Recording Status Section */}
        {isRecording && (
          <View style={styles.recordingStatusContainer}>
            <View style={styles.recordingIndicator}>
              <View
                style={[styles.recordingDot, { backgroundColor: "#ff4444" }]}
              />
              <ThemedText type="defaultSemiBold" style={styles.recordingText}>
                Recording
              </ThemedText>
            </View>
            <ThemedText type="title" style={styles.timer}>
              {formatTime(recordingDuration)}
            </ThemedText>
          </View>
        )}

        {/* Processing Indicator */}
        {isProcessing && (
          <View style={styles.processingContainer}>
            <ActivityIndicator size="large" color="#ff4444" />
            <ThemedText type="defaultSemiBold" style={styles.processingText}>
              Processing transcription...
            </ThemedText>
          </View>
        )}

        {/* Error Display */}
        {error && (
          <View style={styles.errorContainer}>
            <ThemedText style={styles.errorText}>{error}</ThemedText>
          </View>
        )}

        {/* Transcription Display */}
        {hasTranscription && (
          <View style={styles.transcriptionContainer}>
            <ThemedText type="subtitle" style={styles.transcriptionTitle}>
              Transcription
            </ThemedText>
            <ThemedView style={styles.transcriptionBox}>
              {utterances.length > 0 ? (
                utterances.map((utterance: any, index: number) => {
                  const speaker =
                    utterance.speaker !== undefined
                      ? `Speaker ${utterance.speaker + 1}`
                      : "Unknown";
                  const confidence =
                    utterance.words?.[0]?.speaker_confidence ??
                    utterance.speaker_confidence ??
                    0;
                  const confidencePercent = Math.round(confidence * 100);

                  // Color coding based on confidence
                  const getConfidenceColor = (conf: number) => {
                    if (conf >= 0.8) return "#4caf50"; // Green - High confidence
                    if (conf >= 0.6) return "#ff9800"; // Orange - Medium confidence
                    return "#f44336"; // Red - Low confidence
                  };

                  return (
                    <View key={index} style={styles.utteranceItem}>
                      <View style={styles.utteranceHeader}>
                        <ThemedText
                          type="defaultSemiBold"
                          style={styles.speakerLabel}
                        >
                          {speaker}
                        </ThemedText>
                        <View
                          style={[
                            styles.confidenceBadge,
                            { backgroundColor: getConfidenceColor(confidence) },
                          ]}
                        >
                          <ThemedText style={styles.confidenceText}>
                            {confidencePercent}%
                          </ThemedText>
                        </View>
                      </View>
                      <ThemedText style={styles.utteranceText}>
                        {utterance.transcript}
                      </ThemedText>
                    </View>
                  );
                })
              ) : (
                <ThemedText style={styles.transcriptionText}>
                  {transcription}
                </ThemedText>
              )}
            </ThemedView>
            <TouchableOpacity
              style={[
                styles.resetButton,
                { borderColor: Colors[colorScheme ?? "light"].tint },
              ]}
              onPress={resetRecording}
            >
              <ThemedText
                style={[
                  styles.resetButtonText,
                  { color: Colors[colorScheme ?? "light"].tint },
                ]}
              >
                Record New Session
              </ThemedText>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Floating Record Button */}
      <View style={styles.floatingButtonContainer}>
        {!isRecording && !isProcessing && (
          <TouchableOpacity
            style={[
              styles.recordButton,
              { backgroundColor: "#ff4444" },
              !hasTranscription && styles.recordButtonLarge,
            ]}
            onPress={startRecording}
            disabled={isProcessing}
          >
            <IconSymbol
              name="mic.fill"
              size={hasTranscription ? 24 : 32}
              color="#fff"
            />
          </TouchableOpacity>
        )}

        {isRecording && (
          <TouchableOpacity
            style={[styles.stopButton, { backgroundColor: "#ff4444" }]}
            onPress={stopRecording}
          >
            <View style={styles.stopButtonInner} />
          </TouchableOpacity>
        )}
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    paddingBottom: 100,
  },
  header: {
    marginTop: 20,
    marginBottom: 40,
    alignItems: "center",
  },
  title: {
    marginBottom: 8,
    textAlign: "center",
  },
  subtitle: {
    textAlign: "center",
    opacity: 0.7,
  },
  recordingStatusContainer: {
    alignItems: "center",
    marginVertical: 40,
  },
  recordingIndicator: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  recordingDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 8,
  },
  recordingText: {
    fontSize: 18,
  },
  timer: {
    fontSize: 48,
    fontWeight: "bold",
  },
  processingContainer: {
    alignItems: "center",
    marginVertical: 40,
  },
  processingText: {
    marginTop: 16,
    fontSize: 16,
  },
  errorContainer: {
    backgroundColor: "#ffebee",
    padding: 16,
    borderRadius: 8,
    marginVertical: 16,
  },
  errorText: {
    color: "#c62828",
  },
  transcriptionContainer: {
    marginTop: 20,
  },
  transcriptionTitle: {
    marginBottom: 12,
  },
  transcriptionBox: {
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
    minHeight: 200,
  },
  transcriptionText: {
    fontSize: 16,
    lineHeight: 24,
  },
  utteranceItem: {
    marginBottom: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(128, 128, 128, 0.2)",
  },
  utteranceHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
    gap: 8,
  },
  speakerLabel: {
    fontSize: 16,
    fontWeight: "600",
  },
  confidenceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    minWidth: 50,
    alignItems: "center",
  },
  confidenceText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
  utteranceText: {
    fontSize: 16,
    lineHeight: 24,
    marginTop: 4,
  },
  resetButton: {
    borderWidth: 2,
    borderRadius: 8,
    padding: 12,
    alignItems: "center",
  },
  resetButtonText: {
    fontSize: 16,
    fontWeight: "600",
  },
  floatingButtonContainer: {
    position: "absolute",
    bottom: 40,
    left: 0,
    right: 0,
    alignItems: "center",
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
      },
      android: {
        elevation: 8,
      },
    }),
  },
  recordButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: "center",
    alignItems: "center",
  },
  recordButtonLarge: {
    width: 100,
    height: 100,
    borderRadius: 50,
  },
  stopButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: "center",
    alignItems: "center",
  },
  stopButtonInner: {
    width: 32,
    height: 32,
    borderRadius: 4,
    backgroundColor: "#fff",
  },
});
