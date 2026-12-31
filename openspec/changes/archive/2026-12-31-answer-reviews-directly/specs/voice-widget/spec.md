# Spec Delta

## MODIFIED Requirements

### Requirement: A review is decided by voice, press, or time
For a review, the confirmation window SHALL have the initial focus on **Confirm** and SHALL show how many seconds remain until it confirms by itself. The countdown SHALL be 15 seconds. It SHALL run only while neither the user nor the assistant speaks and no action runs, and SHALL start again from 15 seconds after each interruption. The user SHALL count as speaking from the beginning of the speech until its words are recognized or it is dropped as noise. Before the countdown confirms, the widget SHALL make sure that all sound recorded until then has been examined; if this fails, nothing SHALL be confirmed. Assistive technology SHALL be told once about the countdown, not every second.

When the countdown ends, or the user presses Confirm, the widget SHALL close the window, confirm once, and have the result said aloud; once the daily limit is reached, the status line alone SHALL show it. When the model calls `confirm_actions`, the widget SHALL confirm a review only if the user has said something that began after the window opened, and SHALL never confirm a critical action this way. In the composed mode the latest words since then that agree or refuse SHALL in addition agree: they hold a word of agreement of one of the five languages and no refusal, "but", or stop word. A word that the assistant has just said SHALL NOT count, and a phrase that began while the assistant was heard and was not spoken nearby SHALL NOT agree, except with a clear answer that follows the complete question of the assistant in it. While a review is open, a single spoken word, however short, SHALL count as an answer, and so SHALL a phrase with a refusal whose words are not the assistant's. While the assistant is heard, a single word that was not spoken nearby SHALL count only if it is a refusal or a stop word. The assistant's own voice in the microphone, even when misheard, SHALL NOT count as one. In the all-in-one mode the widget SHALL confirm by time only while the connection to the provider is up.

Once something was noticed from the user while a review is open, time SHALL NOT confirm it any more: words that became a turn, a lone stop word, a dropped phrase that may be the user's, or a phrase with audible sound and no words. The same SHALL hold for a window that opens while such a thing was noticed. The widget SHALL then show that it waits for a press, and a press or a spoken yes SHALL still confirm, and a spoken no or **Cancel** SHALL still discard. A phrase that holds no sound worth a text, and the assistant's own voice where it can be told apart, SHALL NOT have this effect, and critical actions SHALL NOT be affected. In the all-in-one mode, where the widget has no words, committed speech of the user SHALL have this effect, and the instructions SHALL tell the assistant to take a lone stop word as a refusal.

In the composed mode, when what was noticed is no lone stop word and no turn, the widget SHALL ask aloud, without a request to the model, that it did not understand and whether to save, in the language of the conversation, once nothing is said or run, and SHALL tell the model with the next turn what was asked. When the model ends the conversation on request and a noticed review is still open, the widget SHALL ask this too. It SHALL ask at most once for a window, SHALL NOT ask when a turn has already made the model the one that asks, and SHALL NOT ask after the daily limit. A corrected record is a new window with its own countdown.

In the composed mode, the widget SHALL itself take a clear answer to a review, without a request to the model: a phrase that began after the window opened and consists only of words that agree, or only of words that refuse. It SHALL confirm or cancel at once and stop the assistant's question. An answer with anything else in it, such as a correction, SHALL go to the model. After the daily limit the widget SHALL take no spoken answer.

In the composed mode, the widget SHALL also ask the user itself to confirm the details, as soon as the window opens and in the language of the conversation, and SHALL NOT have the model's reply to the pending call spoken. For an appointment of calendarBuddy the question SHALL name the appointment. After a clear answer, a press, or the end of the countdown, the widget SHALL say aloud that the record was saved or canceled, and SHALL tell the model with the next turn. When the record could not be saved, or the language has no such sentence, or another call was answered together with the reviewed one, the assistant SHALL say it as in any other answer.

#### Scenario: Time runs out
- **WHEN** 15 seconds pass in silence after the assistant has asked
- **THEN** the window closes, the action runs once, and the assistant says that it was saved

#### Scenario: User speaks
- **WHEN** the user speaks with 3 seconds left and the assistant answers a question about the appointment
- **THEN** the countdown stops for good, and a spoken yes or a press saves

#### Scenario: No in the last second
- **WHEN** the user begins to say "нет" with one second left, and the text is ready only two seconds later
- **THEN** the countdown stops, nothing is stored, and the answer cancels the review

#### Scenario: Sound still on its way
- **WHEN** the countdown ends while recorded sound with the beginning of an answer has not been examined yet
- **THEN** nothing is stored before it is examined, and the answer decides

#### Scenario: Speech service stops during the countdown
- **WHEN** the speech service no longer answers when the countdown ends
- **THEN** nothing is stored, the conversation ends, and the status line says so

#### Scenario: Words from before the window
- **WHEN** the text of something said before the window opened arrives after it has opened, and the model calls `confirm_actions`
- **THEN** nothing is confirmed, and the window stays open

#### Scenario: Assistant misheard as yes
- **WHEN** the loudspeaker plays the assistant's question, nobody speaks, and a rest of it is recognized as "да"
- **THEN** it is not sent as an answer, and nothing is stored because of it

#### Scenario: Short yes during the question
- **WHEN** the user says only "да" close to the device while the assistant is still asking, in the composed mode
- **THEN** the assistant stops speaking, and the review is confirmed

#### Scenario: Short refusal during the question
- **WHEN** the user says "нет, отмени" while the assistant is still asking, in the composed mode
- **THEN** the words reach the assistant, and the countdown does not store the record meanwhile

#### Scenario: Stop during the question
- **WHEN** the user says only "Стоп" while the assistant is still asking, in the composed mode
- **THEN** the assistant stops speaking, the window stays open, and nothing is stored by time

#### Scenario: Stop while it says that it saves
- **WHEN** the countdown has ended and a lone stop word is recognized in the sound that is still being examined
- **THEN** nothing is stored, and the window waits for a press or an answer

#### Scenario: Stop in the assistant's own words
- **WHEN** the question contains "Moment" and the microphone picks it up
- **THEN** the countdown is not held by it

#### Scenario: Noise without a phrase
- **WHEN** a sound opens a phrase that holds too little for a text
- **THEN** the countdown starts again and stores after 15 seconds

#### Scenario: Refusal that cannot be understood
- **WHEN** the user says a short word with two seconds left, and the service can turn it into no word
- **THEN** nothing is stored by time, and the assistant asks once whether to save

#### Scenario: Second unclear answer
- **WHEN** after the question another phrase cannot be understood
- **THEN** nothing is asked again, and the window waits for a yes or a press

#### Scenario: Yes after the question
- **WHEN** the user says "Да" after the question and the model calls `confirm_actions`
- **THEN** the record is stored once

#### Scenario: Question heard back
- **WHEN** the assistant's question is transcribed as the user's words and the model calls `confirm_actions`
- **THEN** nothing is confirmed

#### Scenario: Short remark that is dropped
- **WHEN** the user says "leave it" over the question, the usual rules drop it, and the microphone has not picked up the assistant
- **THEN** nothing is stored by time

#### Scenario: Said after the daily limit
- **WHEN** the daily limit has been reported and the user says something about the open review
- **THEN** nothing is stored by time, and Confirm and Cancel still work

#### Scenario: Model confirms by itself
- **WHEN** the model calls `confirm_actions` although the user has not spoken since the window opened
- **THEN** nothing is confirmed, and the window stays open

#### Scenario: Spoken yes for a deletion
- **WHEN** the window shows a deletion and the model calls `confirm_actions`
- **THEN** nothing is deleted, and the assistant asks for a press on Confirm

#### Scenario: Press and time together
- **WHEN** the user presses Confirm in the moment the countdown ends
- **THEN** the action runs once

#### Scenario: Correction
- **WHEN** the model cancels the review and requests the tool with a new time in one response
- **THEN** the window shows the new time with a new countdown, and the earlier version is not stored

#### Scenario: Saving fails
- **WHEN** the product rejects the action after the confirmation
- **THEN** the status line and the assistant say that it was not saved, and why

#### Scenario: Clear yes
- **WHEN** the assistant has asked "Подтвердите данные встречи." and the user says "Да"
- **THEN** the window closes and the record is stored once without a request to the model, and the user hears that it was saved

#### Scenario: Clear no
- **WHEN** the user answers the question with "Нет, не надо"
- **THEN** the window closes, nothing is stored, no request goes to the model, and the user hears that it was canceled

#### Scenario: No with a correction
- **WHEN** the user answers "Нет, в шестнадцать часов"
- **THEN** the words go to the model, and time does not store the record

#### Scenario: Question and answer in one phrase
- **WHEN** the microphone delivers "Подтвердите данные встречи. Да." as one phrase
- **THEN** the record is stored

#### Scenario: Rest of the question misheard as agreement
- **WHEN** the user begins to speak over the question, and the part before it is recognized as "Sure."
- **THEN** nothing is stored because of it, and the user's own words decide
