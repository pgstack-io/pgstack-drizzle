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
	@test -n "$(VERSION)" || (echo "Usage: make unpublish VERSION=x.y.z" && exit 1)
	npm unpublish @pgstack-io/drizzle@$(VERSION) --force
