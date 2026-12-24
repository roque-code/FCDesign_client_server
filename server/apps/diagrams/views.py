from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.diagrams.services import (
    create_diagram,
    delete_diagram,
    diagram_payload,
    get_diagram,
    list_diagrams,
    student_diagrams,
    update_diagram,
)
from apps.http import current_user, object_body


class ClassDiagramListView(APIView):
    def get(self, request: Request) -> Response:
        return Response({"results": list_diagrams(current_user(request))})

    def post(self, request: Request) -> Response:
        item = create_diagram(current_user(request), object_body(request.data))
        return Response(diagram_payload(item), status=201)


class ClassDiagramDetailView(APIView):
    def get(self, request: Request, diagram_id) -> Response:
        return Response(diagram_payload(get_diagram(current_user(request), diagram_id)))

    def patch(self, request: Request, diagram_id) -> Response:
        item = update_diagram(get_diagram(current_user(request), diagram_id), object_body(request.data))
        return Response(diagram_payload(item))

    def delete(self, request: Request, diagram_id) -> Response:
        delete_diagram(get_diagram(current_user(request), diagram_id))
        return Response(status=204)


class ClassroomStudentDiagramsView(APIView):
    def get(self, request: Request, user_id: int) -> Response:
        return Response(student_diagrams(current_user(request), user_id))
