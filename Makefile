install:
	pnpm install

build:
	pnpm run build

test:
	pnpm run test

login:
	npm login

publish:
	npm publish --access public

unpublish:
	npm unpublish @pgstack-io/drizzle@$$VERSION --force
