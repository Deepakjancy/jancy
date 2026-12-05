.PHONY: dev test evals demo docker-up docker-down

dev:
	npm run dev

test:
	python3 -m unittest discover -s sentinel/tests -v

evals:
	python3 -m sentinel.evals

demo:
	python3 scripts/demo_walkthrough.py

seed:
	python3 scripts/seed_data.py

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down
