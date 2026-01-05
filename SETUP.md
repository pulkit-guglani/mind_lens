# Setup Instructions

## Environment Variables

1. Create a `.env` file in the root directory of the project
2. Add your Deepgram API key:

```
DEEPGRAM_API_KEY=your_actual_deepgram_api_key_here
```

3. The app will automatically load this key when you restart the Expo development server

## Running the App

1. Install dependencies (if not already done):
   ```bash
   npm install
   ```

2. Start the Expo development server:
   ```bash
   npx expo start
   ```

3. The recording page is available in the "Record" tab

## Features

- Floating record button to start recording
- Real-time timer display during recording
- Stop button to end recording and process transcription
- Automatic transcription using Deepgram's Nova-3-Medical model
- Display of transcription results

## Notes

- Make sure to grant microphone permissions when prompted
- The app uses expo-av for audio recording
- Transcription is processed using Deepgram's API with the Nova-3-Medical model

