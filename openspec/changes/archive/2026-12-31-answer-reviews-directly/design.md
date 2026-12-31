# Design

## 1. The widget takes a clear answer

A phrase is a clear answer when all its words belong to one short list: agreements ("да", "всё верно", "сохрани"), or refusals ("нет", "не надо", "отмени"), with fillers such as "спасибо". Everything else goes to the model as before, above all corrections ("нет, в четыре") and "неверно", after which the user wants to change something. "Да нет" is left to the model.

The widget then confirms or cancels, says a fixed sentence ("Готово, сохранено.", "Хорошо, отменено."), and tells the model with its next turn. No request to the model is needed. A press and the end of the countdown are answered with the same sentences. If the product refuses the record, the model tells the reason, because only it can put the text into words.

**Alternative:** a faster model or prompt. It would still cost a request and seconds, and could still ask back.

## 2. The widget asks

The result of a reviewed call must reach Claude Code at once, because an open tool call times out after two minutes. So the turn is still sent, but its text is not spoken, and the result tells the model to answer only "OK". The question is heard one request earlier. If the response also contained another call, whose result may matter to the user, or the language has no fixed sentence, the model asks and speaks as before.

The question names an appointment only for calendarBuddy's reviews, the only ones today. Other products get "Подтвердите данные.". For this, a confirmation names its product when all its actions belong to one.

## 3. The assistant's voice in the microphone

- A phrase that began while the assistant was heard and was not spoken nearby never agrees. Until now this applied only once the microphone was known to pick up the loudspeaker, which is not yet known in the first question.
- The exception: the microphone often delivers the question and the answer after it as one phrase. If the words of the question are there up to its last one, what follows is the user's.
- A single word of such a phrase counts only if it is a refusal or a stop word. A lone agreement is not trusted there, but it holds the countdown and the user is asked again, as after every unclear phrase.
- An answer in one phrase with the question counts as begun when the question ended, because the phrase itself may be as old as the window.
- "Подтверждаю" resembles "Подтвердите" and would be taken for the echo of it. An agreement after the question is therefore compared exactly.

A wrong "no" costs a repetition, a wrong "yes" stores something the user refused. So a clear no counts on weaker signs than a clear yes.

## 4. Limits

- An answer spoken in the first half second of the question can still be covered by it. The question is asked again or the window waits, unless the service hears nothing but the question; then the countdown starts.
- The widget's sentences exist in the five languages of the speech service.
