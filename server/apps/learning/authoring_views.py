from django.http import HttpResponse
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Profile
from apps.http import current_user, object_body
from apps.learning.authoring import (
    bank_payload,
    catalog_payload,
    create_challenge,
    create_path,
    delete_challenge,
    delete_path,
    list_paths,
    path_detail,
    read_challenge,
    set_assignments,
    set_challenges,
    update_challenge,
    update_entry,
    update_path,
)
from apps.learning.csv_import import (
    export_challenges,
    formats_payload,
    import_challenges,
    template_csv,
)
from apps.learning.figures import store_figure, visible_figure
from apps.learning.subjects import request_lab_subject
from config.errors import DomainError


class CatalogView(APIView):
    def get(self, request: Request) -> Response:
        return Response(catalog_payload(current_user(request), request_lab_subject(request)))


class BankView(APIView):
    def get(self, request: Request) -> Response:
        return Response(bank_payload(current_user(request), request_lab_subject(request)))


class ChallengeCsvView(APIView):
    def get(self, request: Request) -> Response:
        teacher = _teacher(request)
        kind = request.query_params.get("tipo")
        if not isinstance(kind, str) or not kind:
            return Response(formats_payload())
        if request.query_params.get("contenido") == "retos":
            shelf = request.query_params.get("banco") or "catalogo"
            return Response(export_challenges(teacher, kind, shelf, request_lab_subject(request)))
        return Response({"tipo": kind, "filename": f"{kind}.csv", "csv": template_csv(kind)})

    def post(self, request: Request) -> Response:
        teacher = _teacher(request)
        data = object_body(request.data)
        payload = dict(data)
        payload["subject"] = request_lab_subject(request)
        return Response(
            import_challenges(teacher, payload.get("csv"), payload["subject"]), status=201
        )


def _teacher(request: Request):
    user = current_user(request)
    if user.profile.role != Profile.TEACHER:
        raise DomainError("Solo un docente puede armar rutas.", status_code=403)
    return user


class AuthoredListView(APIView):
    def get(self, request: Request) -> Response:
        return Response(list_paths(current_user(request), request_lab_subject(request)))

    def post(self, request: Request) -> Response:
        data = object_body(request.data)
        data["subject"] = request_lab_subject(request)
        return Response(create_path(current_user(request), data), status=201)


class AuthoredDetailView(APIView):
    def get(self, request: Request, path_id) -> Response:
        return Response(path_detail(current_user(request), path_id))

    def patch(self, request: Request, path_id) -> Response:
        return Response(update_path(current_user(request), path_id, object_body(request.data)))

    def delete(self, request: Request, path_id) -> Response:
        delete_path(current_user(request), path_id)
        return Response(status=204)


class ChallengeFigureCollectionView(APIView):
    def post(self, request: Request) -> Response:
        teacher = _teacher(request)
        data = object_body(request.data)
        return Response(store_figure(teacher, data.get("image")), status=201)


class ChallengeFigureView(APIView):
    def get(self, request: Request, figure_id) -> HttpResponse:
        figure = visible_figure(current_user(request), figure_id)
        response = HttpResponse(bytes(figure.content), content_type=figure.content_type)
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, max-age=86400"
        return response


class AuthoredChallengeCollectionView(APIView):
    def post(self, request: Request) -> Response:
        return Response(
            create_challenge(
                current_user(request),
                {**object_body(request.data), "subject": request_lab_subject(request)},
            ),
            status=201,
        )


class AuthoredChallengeEditorView(APIView):
    def get(self, request: Request, challenge_id) -> Response:
        return Response(read_challenge(current_user(request), challenge_id))

    def patch(self, request: Request, challenge_id) -> Response:
        return Response(
            update_challenge(current_user(request), challenge_id, object_body(request.data))
        )

    def delete(self, request: Request, challenge_id) -> Response:
        delete_challenge(current_user(request), challenge_id)
        return Response(status=204)


class AuthoredChallengesView(APIView):
    def put(self, request: Request, path_id) -> Response:
        data = object_body(request.data)
        return Response(
            set_challenges(
                current_user(request),
                path_id,
                data.get("challenge_ids"),
                data.get("entry_ids"),
            )
        )


class AuthoredEntryView(APIView):
    def patch(self, request: Request, path_id, challenge_id) -> Response:
        return Response(
            update_entry(
                current_user(request),
                path_id,
                challenge_id,
                object_body(request.data),
            )
        )


class AuthoredAssignmentsView(APIView):
    def put(self, request: Request, path_id) -> Response:
        data = object_body(request.data)
        return Response(
            set_assignments(
                current_user(request),
                path_id,
                data.get("community_ids"),
                data.get("student_ids"),
            )
        )
