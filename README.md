# Закуп theMart

Программа отдела закупа: заказ поставщику, распределение по магазинам, приход по факту, перемещения. Данные — в Supabase (проект x.o.strong@mail.ru's Project, таблицы zakup_*). Сайт — Netlify (zakup-themart), публикуется из этого репозитория.

vendor/bgremoval.mjs — сборка @imgly/background-removal 1.4.5 (AGPL-3.0) для удаления фона в браузере; модель загружается с cdn.jsdelivr.net (@imgly/background-removal-data 1.4.5).
Точный режим удаления фона: BiRefNet-lite (MIT), onnx-community/BiRefNet_lite-ONNX через @huggingface/transformers 4.3.1, модель загружается с Hugging Face.
